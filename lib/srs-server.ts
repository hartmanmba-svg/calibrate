import { createAdminClient } from '@/lib/supabase/admin'
import { CASE_TYPE_LABELS } from '@/lib/case-types'
import type { CaseType } from '@/lib/supabase/types'
import {
  rowToSrsState,
  safeTimeZone,
  startOfLocalDay,
  retrievability,
  isTroubleCard,
  type SrsState,
} from '@/lib/srs'

// ----------------------------------------------------------------
// Study data loader. The live schema has drifted from the original
// migrations (decks/tags vs modality/case_type), so card rows are read
// with select('*') and normalized here. Everything downstream works
// off StudyCard and never touches raw rows.
// ----------------------------------------------------------------

export const FREE_CARD_LIMIT = 20
export const DEFAULT_NEW_PER_DAY = 15
const PAGE = 1000

export const MODALITY_LABELS: Record<string, string> = {
  ssep: 'SSEP',
  mep: 'MEP',
  emg_free: 'Free-run EMG',
  emg_triggered: 'Triggered EMG',
  eeg: 'EEG',
  baep: 'BAEP',
  vep: 'VEP',
  dwave: 'D-wave',
}

export type StudyCard = {
  id: string
  front: string
  back: string
  explanation: string | null
  modality: string | null
  caseType: string | null
  cardType: string | null
  deckId: string | null
  createdAt: string | null
  labels: string[]
}

export type UserReview = SrsState & { cardId: string; createdAt: string | null }

export type StudyProfile = {
  timezone: string
  newPerDay: number
  examDate: string | null
  careerStage: string | null
}

export type StudyData = {
  cards: StudyCard[]
  cardById: Map<string, StudyCard>
  reviews: Map<string, UserReview>
  profile: StudyProfile
  introducedToday: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>

async function fetchAll(
  build: (from: number, to: number) => PromiseLike<{ data: AnyRow[] | null; error: { message: string } | null }>
): Promise<AnyRow[]> {
  const out: AnyRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) break
  }
  return out
}

function normalizeCard(r: AnyRow): StudyCard {
  const modality = typeof r.modality === 'string' ? r.modality : null
  const caseType = typeof r.case_type === 'string' ? r.case_type : null
  const tags: string[] = Array.isArray(r.tags) ? r.tags.filter((t: unknown) => typeof t === 'string') : []
  const labels: string[] = []
  if (modality) labels.push(MODALITY_LABELS[modality] ?? modality.toUpperCase())
  if (caseType) labels.push(CASE_TYPE_LABELS[caseType as CaseType] ?? caseType)
  for (const t of tags) if (!labels.includes(t)) labels.push(t)
  return {
    id: r.id,
    front: r.front,
    back: r.back,
    explanation: r.explanation ?? null,
    modality,
    caseType,
    cardType: typeof r.card_type === 'string' ? r.card_type : null,
    deckId: r.deck_id ?? null,
    createdAt: r.created_at ?? null,
    labels: labels.slice(0, 3),
  }
}

export async function loadStudyData(userId: string): Promise<StudyData> {
  const admin = createAdminClient()

  const [cardRows, reviewRows, profileRes] = await Promise.all([
    fetchAll((a, b) =>
      admin.from('cards').select('*').order('created_at', { ascending: true }).order('id').range(a, b)
    ),
    fetchAll((a, b) =>
      admin.from('card_reviews').select('*').eq('user_id', userId).range(a, b)
    ),
    admin.from('profiles').select('*').eq('id', userId).maybeSingle(),
  ])

  const p = (profileRes.data ?? {}) as AnyRow
  const profile: StudyProfile = {
    timezone: safeTimeZone(p.timezone),
    newPerDay:
      typeof p.new_cards_per_day === 'number' ? p.new_cards_per_day : DEFAULT_NEW_PER_DAY,
    examDate: p.exam_date ?? null,
    careerStage: p.career_stage ?? null,
  }

  const cards = cardRows.map(normalizeCard)
  const cardById = new Map(cards.map((c) => [c.id, c]))

  const dayStart = startOfLocalDay(new Date(), profile.timezone).getTime()
  let introducedToday = 0
  const reviews = new Map<string, UserReview>()
  for (const r of reviewRows) {
    if (!cardById.has(r.card_id)) continue
    reviews.set(r.card_id, {
      ...rowToSrsState(r as Parameters<typeof rowToSrsState>[0]),
      cardId: r.card_id,
      createdAt: r.created_at ?? null,
    })
    if (r.created_at && new Date(r.created_at).getTime() >= dayStart) introducedToday++
  }

  return { cards, cardById, reviews, profile, introducedToday }
}

// ----------------------------------------------------------------
// Filtering + session assembly
// ----------------------------------------------------------------

export type StudyFilter = {
  modality?: string | null
  caseType?: string | null
  deckId?: string | null
}

export function matchesFilter(c: StudyCard, f: StudyFilter): boolean {
  if (f.modality && c.modality !== f.modality) return false
  if (f.caseType && c.caseType !== f.caseType) return false
  if (f.deckId && c.deckId !== f.deckId) return false
  return true
}

export type SessionMode = 'standard' | 'ahead' | 'trouble' | 'extra'

export type SessionPlan = {
  items: { card: StudyCard; srs: SrsState | null }[]
  dueTotal: number
  newAllowance: number
  newBlockedByPlan: boolean
  newRemainingInPool: number
  nextDueAt: string | null
}

const REVIEW_CAP = 60
const NEW_SESSION_CAP = 20

export function buildSession(
  data: StudyData,
  filter: StudyFilter,
  mode: SessionMode,
  isFree: boolean
): SessionPlan {
  const now = new Date()
  const pool = data.cards.filter((c) => matchesFilter(c, filter))

  const due: { card: StudyCard; srs: SrsState; r: number }[] = []
  const unseen: StudyCard[] = []
  let nextDueAt: string | null = null

  for (const card of pool) {
    const srs = data.reviews.get(card.id)
    if (!srs) {
      unseen.push(card)
      continue
    }
    if (new Date(srs.due) <= now) {
      due.push({ card, srs, r: retrievability(srs, now) })
    } else if (!nextDueAt || srs.due < nextDueAt) {
      nextDueAt = srs.due
    }
  }

  // Most at-risk first: lowest recall probability, then oldest due.
  due.sort((a, b) => a.r - b.r || a.srs.due.localeCompare(b.srs.due))

  const totalIntroduced = data.reviews.size
  const freeRemaining = isFree ? Math.max(0, FREE_CARD_LIMIT - totalIntroduced) : Infinity
  const dailyRemaining = Math.max(0, data.profile.newPerDay - data.introducedToday)
  const dailyBudget = mode === 'extra' ? 10 : dailyRemaining
  const newAllowance = Math.min(dailyBudget, freeRemaining, NEW_SESSION_CAP, unseen.length)

  const plan: SessionPlan = {
    items: [],
    dueTotal: due.length,
    newAllowance,
    newBlockedByPlan: isFree && freeRemaining === 0 && unseen.length > 0,
    newRemainingInPool: unseen.length,
    nextDueAt,
  }

  if (mode === 'trouble') {
    plan.items = pool
      .map((card) => ({ card, srs: (data.reviews.get(card.id) ?? null) as SrsState | null }))
      .filter((x): x is { card: StudyCard; srs: SrsState } => !!x.srs && isTroubleCard(x.srs))
      .sort((a, b) => b.srs.lapses - a.srs.lapses)
      .slice(0, 30)
    return plan
  }

  if (mode === 'ahead') {
    plan.items = pool
      .map((card) => ({ card, srs: (data.reviews.get(card.id) ?? null) as SrsState | null }))
      .filter((x): x is { card: StudyCard; srs: SrsState } => !!x.srs && new Date(x.srs.due) > now)
      .sort((a, b) => a.srs.due.localeCompare(b.srs.due))
      .slice(0, 20)
    return plan
  }

  const reviews = due.slice(0, REVIEW_CAP)
  const fresh = unseen.slice(0, newAllowance)

  // Interleave: one new card after every three reviews, so a session
  // never front-loads all the hard unfamiliar material.
  let ri = 0
  let ni = 0
  while (ri < reviews.length || ni < fresh.length) {
    for (let k = 0; k < 3 && ri < reviews.length; k++, ri++) {
      plan.items.push({ card: reviews[ri].card, srs: reviews[ri].srs })
    }
    if (ni < fresh.length) plan.items.push({ card: fresh[ni++], srs: null })
  }
  return plan
}
