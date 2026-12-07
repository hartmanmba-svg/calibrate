// ----------------------------------------------------------------
// Calibrate SRS core — isomorphic (runs on server and in the browser)
//
// One scheduler config, one state shape, one set of conversions.
// The server is authoritative; the client runs the same deterministic
// scheduler (fuzz off) to preview intervals and re-queue learning
// cards inside a session without waiting on the network.
// ----------------------------------------------------------------

import {
  FSRS,
  generatorParameters,
  createEmptyCard,
  Rating,
  State,
  type Card as FsrsCard,
  type Grade,
} from 'ts-fsrs'

export type CalibrateRating = 1 | 2 | 3
export type SrsStateName = 'new' | 'learning' | 'review' | 'relearning'

/** Serializable FSRS card state (safe to pass server → client). */
export type SrsState = {
  due: string
  stability: number
  difficulty: number
  elapsed_days: number
  scheduled_days: number
  reps: number
  lapses: number
  learning_steps: number
  state: SrsStateName
  last_review: string | null
}

export const RATING_TO_GRADE: Record<CalibrateRating, Grade> = {
  1: Rating.Again,
  2: Rating.Hard,
  3: Rating.Good,
}

const NAME_TO_STATE: Record<SrsStateName, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
}

const STATE_TO_NAME: Record<number, SrsStateName> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
}

/** Desired retention 0.90 is the FSRS default and the right target for
 *  long-horizon professional knowledge. Fuzz stays off so the client
 *  preview matches what the server writes. */
export const DESIRED_RETENTION = 0.9

let scheduler: FSRS | null = null
export function getScheduler(): FSRS {
  if (!scheduler) {
    scheduler = new FSRS(
      generatorParameters({
        request_retention: DESIRED_RETENTION,
        maximum_interval: 365 * 3,
        enable_fuzz: false,
        enable_short_term: true,
      })
    )
  }
  return scheduler
}

export function newSrsState(now: Date): SrsState {
  return toSrsState(createEmptyCard(now))
}

export function toFsrsCard(s: SrsState): FsrsCard {
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsed_days,
    scheduled_days: s.scheduled_days,
    reps: s.reps,
    lapses: s.lapses,
    learning_steps: s.learning_steps ?? 0,
    state: NAME_TO_STATE[s.state] ?? State.New,
    last_review: s.last_review ? new Date(s.last_review) : undefined,
  }
}

export function toSrsState(c: FsrsCard): SrsState {
  return {
    due: c.due.toISOString(),
    stability: c.stability,
    difficulty: c.difficulty,
    elapsed_days: c.elapsed_days,
    scheduled_days: c.scheduled_days,
    reps: c.reps,
    lapses: c.lapses,
    learning_steps: c.learning_steps ?? 0,
    state: STATE_TO_NAME[c.state] ?? 'learning',
    last_review: c.last_review ? c.last_review.toISOString() : null,
  }
}

/** Normalize a card_reviews row (learning_steps may be absent pre-migration). */
export function rowToSrsState(r: {
  due: string
  stability: number
  difficulty: number
  elapsed_days: number
  scheduled_days: number
  reps: number
  lapses: number
  state: string
  last_review: string | null
  learning_steps?: number | null
}): SrsState {
  let steps = r.learning_steps ?? null
  // Pre-migration rows: a learning card with reps has finished step 0.
  if (steps === null) steps = r.state === 'learning' && r.reps >= 1 ? 1 : 0
  return {
    due: r.due,
    stability: r.stability,
    difficulty: r.difficulty,
    elapsed_days: r.elapsed_days,
    scheduled_days: r.scheduled_days,
    reps: r.reps,
    lapses: r.lapses,
    learning_steps: steps,
    state: (['new', 'learning', 'review', 'relearning'] as const).includes(
      r.state as SrsStateName
    )
      ? (r.state as SrsStateName)
      : 'new',
    last_review: r.last_review,
  }
}

/** Apply one rating. Pure. */
export function applyRating(
  s: SrsState,
  rating: CalibrateRating,
  at: Date
): { next: SrsState; elapsedDays: number } {
  const { card, log } = getScheduler().next(toFsrsCard(s), at, RATING_TO_GRADE[rating])
  return { next: toSrsState(card), elapsedDays: log.elapsed_days }
}

export function formatInterval(due: Date, now: Date): string {
  const mins = Math.round((due.getTime() - now.getTime()) / 60_000)
  if (mins < 1) return '< 1 min'
  if (mins < 60) return `${mins} min`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} hr`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} day${days === 1 ? '' : 's'}`
  const months = Math.round(days / 30.4)
  if (months < 12) return `${months} mo`
  return `${(days / 365).toFixed(1).replace(/\.0$/, '')} yr`
}

export function previewIntervals(
  s: SrsState,
  now: Date
): Record<CalibrateRating, string> {
  const out = {} as Record<CalibrateRating, string>
  for (const r of [1, 2, 3] as const) {
    out[r] = formatInterval(new Date(applyRating(s, r, now).next.due), now)
  }
  return out
}

/** Current probability of recall, 0–1 (1 for never-reviewed cards). */
export function retrievability(s: SrsState, now: Date): number {
  if (s.state === 'new' || !s.last_review) return 1
  return getScheduler().get_retrievability(toFsrsCard(s), now, false)
}

/** A card the user keeps forgetting. Surfaced for targeted drilling. */
export const LEECH_LAPSES = 4
export function isTroubleCard(s: Pick<SrsState, 'lapses'>): boolean {
  return s.lapses >= LEECH_LAPSES
}

// ----------------------------------------------------------------
// Local-time helpers. Streaks, missions and daily limits follow the
// user's calendar day, not UTC.
// ----------------------------------------------------------------

export function safeTimeZone(tz: string | null | undefined): string {
  if (!tz) return 'America/New_York'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return 'America/New_York'
  }
}

function parts(at: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const p: Record<string, string> = {}
  for (const { type, value } of f.formatToParts(at)) p[type] = value
  return {
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    h: Number(p.hour),
    min: Number(p.minute),
    s: Number(p.second),
  }
}

/** 'YYYY-MM-DD' in the user's zone. */
export function localDateKey(at: Date, tz: string): string {
  const { y, m, d } = parts(at, tz)
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function localHour(at: Date, tz: string): number {
  return parts(at, tz).h
}

/** UTC instant of local midnight for the day containing `at`. */
export function startOfLocalDay(at: Date, tz: string): Date {
  const { y, m, d, h, min, s } = parts(at, tz)
  const asUtc = Date.UTC(y, m - 1, d, h, min, s)
  const offsetMs = asUtc - Math.floor(at.getTime() / 1000) * 1000
  return new Date(Date.UTC(y, m - 1, d) - offsetMs)
}

export function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}
