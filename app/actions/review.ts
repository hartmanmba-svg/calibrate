'use server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { totalXpForLevel } from '@/lib/xp'
import { BADGE_DEFINITIONS } from '@/lib/badges'
import { checkCredentials } from '@/app/actions/credentials'
import type { BadgeKey } from '@/lib/badges'
import type { Json } from '@/lib/supabase/types'
import {
  applyRating,
  newSrsState,
  rowToSrsState,
  safeTimeZone,
  localDateKey,
  localHour,
  startOfLocalDay,
  addDaysKey,
  type CalibrateRating,
  type SrsState,
} from '@/lib/srs'

// ----------------------------------------------------------------
// Constants
// ----------------------------------------------------------------

const XP_BASE: Record<1 | 2 | 3, number> = { 1: 5, 2: 10, 3: 15 }

function streakMultiplier(streak: number): number {
  if (streak >= 30) return 2
  if (streak >= 15) return 1.5
  if (streak >= 8) return 1.2
  return 1
}

// ----------------------------------------------------------------
// Types
// ----------------------------------------------------------------

export type ProcessReviewResult = {
  /** false when the nonce was already processed (offline replay) */
  applied: boolean
  /** Authoritative post-review FSRS state */
  nextState: SrsState | null
  xpEarned: number
  newLevel: number
  oldLevel: number
  newStreak: number
  scheduledDays: number
  dueAt: string
  earnedBadges: string[]
  completedMissions: string[]
  credentialsUpdated: boolean
}

export type ReviewContext = {
  totalReviews: number
  currentStreak: number
  consecutiveGotIt: number
  sessionCardCount: number
  reviewHour: number
  spinalScore: number | null
  orReadiness: number | null
  rating: 1 | 2 | 3
}

// ----------------------------------------------------------------
// Daily missions types
// ----------------------------------------------------------------

type Mission = {
  key: string
  completed: boolean
  xp_reward: number
}

export type DailyMissions = {
  date: string
  missions: Mission[]
}

const DEFAULT_MISSIONS: Mission[] = [
  { key: 'review_20', completed: false, xp_reward: 30 },
  { key: 'drill_80', completed: false, xp_reward: 50 },
  { key: 'maintain_streak', completed: false, xp_reward: 10 },
]

// ----------------------------------------------------------------
// Badge checking
// ----------------------------------------------------------------

async function checkAndAwardBadges(
  userId: string,
  context: ReviewContext
): Promise<string[]> {
  const admin = createAdminClient()

  // Fetch existing badge keys for this user
  const { data: existingRows } = await admin
    .from('badges')
    .select('badge_key')
    .eq('user_id', userId)

  const existingKeys = new Set((existingRows ?? []).map((r) => r.badge_key))

  const newBadges: { user_id: string; badge_key: BadgeKey }[] = []

  for (const def of BADGE_DEFINITIONS) {
    if (existingKeys.has(def.key)) continue

    let earned = false
    switch (def.key) {
      case 'first_review':
        earned = context.totalReviews >= 1
        break
      case 'streak_7':
        earned = context.currentStreak >= 7
        break
      case 'streak_30':
        earned = context.currentStreak >= 30
        break
      case 'speed_run':
        earned = context.sessionCardCount >= 20
        break
      case 'sharp_eye':
        earned = context.consecutiveGotIt >= 10
        break
      case 'night_owl':
        earned = context.reviewHour >= 22
        break
      case 'early_bird':
        earned = context.reviewHour < 7
        break
      case 'spinal_specialist':
        earned = context.spinalScore !== null && context.spinalScore > 80
        break
      case 'centurion':
        earned = context.totalReviews >= 100
        break
      case 'cnim_ready':
        earned = context.orReadiness !== null && context.orReadiness > 75
        break
    }

    if (earned) {
      newBadges.push({ user_id: userId, badge_key: def.key })
    }
  }

  if (newBadges.length > 0) {
    await admin.from('badges').insert(newBadges)
  }

  return newBadges.map((b) => b.badge_key)
}

// ----------------------------------------------------------------
// Daily missions
// ----------------------------------------------------------------

async function checkDailyMissions(
  userId: string,
  context: { todayDate: string; reviewsToday: number; streak: number }
): Promise<string[]> {
  const admin = createAdminClient()

  const { data: profileRow } = await admin
    .from('profiles')
    .select('daily_missions, xp')
    .eq('id', userId)
    .single()

  if (!profileRow) return []

  // Parse or reset missions
  let dm: DailyMissions | null = null
  const raw = profileRow.daily_missions as DailyMissions | null

  if (raw && raw.date === context.todayDate) {
    dm = raw
  } else {
    dm = { date: context.todayDate, missions: DEFAULT_MISSIONS.map((m) => ({ ...m })) }
  }

  const completedKeys: string[] = []
  let xpBonus = 0

  const updatedMissions = dm.missions.map((mission) => {
    if (mission.completed) return mission

    let nowComplete = false
    if (mission.key === 'review_20' && context.reviewsToday >= 20) nowComplete = true
    if (mission.key === 'maintain_streak' && context.streak >= 1) nowComplete = true
    // drill_80 is not auto-completable from processReview (requires a separate drill score)

    if (nowComplete) {
      completedKeys.push(mission.key)
      xpBonus += mission.xp_reward
      return { ...mission, completed: true }
    }
    return mission
  })

  dm.missions = updatedMissions

  const updatePayload: { daily_missions: Json; xp?: number } = {
    daily_missions: dm as unknown as Json,
  }

  if (xpBonus > 0) {
    updatePayload.xp = (profileRow.xp ?? 0) + xpBonus
  }

  await admin.from('profiles').update(updatePayload).eq('id', userId)

  return completedKeys
}

// ----------------------------------------------------------------
// Action
// ----------------------------------------------------------------

export type ReviewOptions = {
  /** Client-generated UUID; makes offline replays idempotent. */
  nonce?: string
  /** When the user actually tapped the rating (offline replays). */
  reviewedAt?: string
  /** IANA zone from the browser, e.g. 'America/New_York'. */
  timezone?: string
  /** Reviews answered in this session so far, for the speed_run badge. */
  sessionCount?: number
}

const NOOP_RESULT: ProcessReviewResult = {
  applied: false,
  nextState: null,
  xpEarned: 0,
  newLevel: 1,
  oldLevel: 1,
  newStreak: 0,
  scheduledDays: 0,
  dueAt: new Date(0).toISOString(),
  earnedBadges: [],
  completedMissions: [],
  credentialsUpdated: false,
}

/** Accept the client's timestamp for offline replays, within sane bounds. */
function resolveReviewTime(reviewedAt: string | undefined, serverNow: Date): Date {
  if (!reviewedAt) return serverNow
  const t = new Date(reviewedAt)
  if (Number.isNaN(t.getTime())) return serverNow
  const weekMs = 7 * 86_400_000
  if (t.getTime() > serverNow.getTime() + 60_000) return serverNow
  if (t.getTime() < serverNow.getTime() - weekMs) return serverNow
  return t
}

function isMissingColumn(err: { message?: string } | null, column: string): boolean {
  return !!err?.message && err.message.includes(column)
}

export async function processReview(
  cardId: string,
  calibrateRating: CalibrateRating,
  opts: ReviewOptions | string = {}
): Promise<ProcessReviewResult> {
  // Back-compat: older clients passed the nonce as the third argument.
  const options: ReviewOptions = typeof opts === 'string' ? { nonce: opts } : opts
  if (![1, 2, 3].includes(calibrateRating)) throw new Error('Invalid rating')

  const supabase = createClient()
  const admin = createAdminClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  // Idempotency: a replayed nonce for this user is a no-op.
  if (options.nonce) {
    const { count: already } = await admin
      .from('review_log')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .eq('client_nonce' as any, options.nonce)
    if (already && already > 0) return NOOP_RESULT
  }

  const now = resolveReviewTime(options.reviewedAt, new Date())

  // ── Profile (select * so pre-migration columns don't break) ──
  const { data: profileRaw, error: profileError } = await admin
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle()
  if (!profileRaw) throw new Error(`Profile not found${profileError ? `: ${profileError.message}` : ''}`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = profileRaw as any
  const tz = safeTimeZone(options.timezone ?? (p.timezone as string | null))

  // ── FSRS ─────────────────────────────────────────────────────
  const { data: existing } = await admin
    .from('card_reviews')
    .select('*')
    .eq('user_id', user.id)
    .eq('card_id', cardId)
    .maybeSingle()

  const prev: SrsState = existing ? rowToSrsState(existing) : newSrsState(now)
  const { next, elapsedDays } = applyRating(prev, calibrateRating, now)

  const reviewRow = {
    user_id: user.id,
    card_id: cardId,
    due: next.due,
    stability: next.stability,
    difficulty: next.difficulty,
    elapsed_days: next.elapsed_days,
    scheduled_days: next.scheduled_days,
    reps: next.reps,
    lapses: next.lapses,
    state: next.state,
    last_review: now.toISOString(),
    updated_at: new Date().toISOString(),
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reviews = admin.from('card_reviews') as any
  let { error: upsertError } = await reviews.upsert(
    { ...reviewRow, learning_steps: next.learning_steps },
    { onConflict: 'user_id,card_id' }
  )
  if (isMissingColumn(upsertError, 'learning_steps')) {
    // Migration 20261129000000 not applied yet — write what we can.
    ;({ error: upsertError } = await reviews.upsert(reviewRow, { onConflict: 'user_id,card_id' }))
  }
  if (upsertError) throw new Error(`Saving review failed: ${upsertError.message}`)

  // Append-only history. fsrs_state is the state the card was in when answered.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: logError } = await (admin.from('review_log') as any).insert({
    user_id: user.id,
    card_id: cardId,
    rating: calibrateRating,
    fsrs_state: prev.state,
    scheduled_days: next.scheduled_days,
    elapsed_days: elapsedDays,
    reviewed_at: now.toISOString(),
    ...(options.nonce ? { client_nonce: options.nonce } : {}),
  })
  if (logError) {
    // Unique nonce collision = concurrent replay of the same review.
    if (logError.code === '23505') return { ...NOOP_RESULT, nextState: next }
    console.error('[processReview] review_log insert failed:', logError.message)
  }

  // ── Streak (user's local calendar day) ───────────────────────
  const profile = {
    xp: (p.xp ?? 0) as number,
    level: (p.level ?? 1) as number,
    streak: (p.streak ?? 0) as number,
    streak_shield: (p.streak_shield ?? false) as boolean,
    last_review_date: (p.last_review_date ?? null) as string | null,
    consecutive_got_it: (p.consecutive_got_it ?? 0) as number,
  }

  const today = localDateKey(now, tz)
  const yesterday = addDaysKey(today, -1)

  let newStreak = profile.streak
  let newShield = profile.streak_shield
  let lastReviewDate = profile.last_review_date

  if (!profile.last_review_date || profile.last_review_date < today) {
    if (!profile.last_review_date || profile.last_review_date === yesterday) {
      newStreak = profile.streak + 1
    } else if (profile.streak_shield && profile.last_review_date === addDaysKey(today, -2)) {
      // Shield covers exactly one missed day.
      newStreak = profile.streak + 1
      newShield = false
    } else {
      newStreak = 1
    }
    lastReviewDate = today
  }
  // Earn a shield at 30 days if not holding one.
  if (newStreak >= 30 && newStreak % 30 === 0 && !newShield && profile.streak < newStreak) {
    newShield = true
  }

  const multiplier = streakMultiplier(newStreak)
  const xpEarned = Math.round(XP_BASE[calibrateRating] * multiplier)
  const newXp = profile.xp + xpEarned

  let newLevel = profile.level
  while (newXp >= totalXpForLevel(newLevel + 1)) newLevel++

  const newConsecutive = calibrateRating === 3 ? profile.consecutive_got_it + 1 : 0

  await admin
    .from('profiles')
    .update({
      xp: newXp,
      level: newLevel,
      streak: newStreak,
      streak_shield: newShield,
      last_review_date: lastReviewDate,
      consecutive_got_it: newConsecutive,
      updated_at: new Date().toISOString(),
    })
    .eq('id', user.id)

  // ── Counts for badges + missions ─────────────────────────────
  const dayStart = startOfLocalDay(now, tz).toISOString()
  const [{ count: totalReviews }, { count: reviewsToday }, { data: scoreRows }] =
    await Promise.all([
      admin
        .from('review_log')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id),
      admin
        .from('review_log')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .gte('reviewed_at', dayStart),
      admin
        .from('readiness_scores')
        .select('score_type, score')
        .eq('user_id', user.id)
        .eq('score_type', 'or_readiness'),
    ])

  const orReadiness = scoreRows?.[0]?.score ?? null

  const earnedBadges = await checkAndAwardBadges(user.id, {
    totalReviews: totalReviews ?? 0,
    currentStreak: newStreak,
    consecutiveGotIt: newConsecutive,
    sessionCardCount: options.sessionCount ?? 1,
    reviewHour: localHour(now, tz),
    spinalScore: null,
    orReadiness,
    rating: calibrateRating,
  })

  const completedMissions = await checkDailyMissions(user.id, {
    todayDate: today,
    reviewsToday: reviewsToday ?? 0,
    streak: newStreak,
  })

  let credentialsUpdated = false
  try {
    credentialsUpdated = await checkCredentials(user.id)
  } catch {
    // Non-fatal
  }

  return {
    applied: true,
    nextState: next,
    xpEarned,
    newLevel,
    oldLevel: profile.level,
    newStreak,
    scheduledDays: next.scheduled_days,
    dueAt: next.due,
    earnedBadges,
    completedMissions,
    credentialsUpdated,
  }
}

/** Save the browser's time zone so cron jobs and pages agree with the client. */
export async function saveTimezone(timezone: string): Promise<void> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return
  const tz = safeTimeZone(timezone)
  const admin = createAdminClient()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (admin.from('profiles') as any).update({ timezone: tz }).eq('id', user.id)
}
