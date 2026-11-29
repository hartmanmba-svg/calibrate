// ----------------------------------------------------------------
// Study planning math — pure functions, no I/O.
// ----------------------------------------------------------------

import { addDaysKey, localDateKey, retrievability, type SrsState } from '@/lib/srs'

/** Days reserved before the exam for consolidation, with no new material. */
export const EXAM_BUFFER_DAYS = 14

export type ForecastDay = { key: string; count: number }

/** Reviews coming due per local day. Overdue cards count toward today. */
export function reviewForecast(
  reviews: Pick<SrsState, 'due'>[],
  tz: string,
  days = 7,
  now = new Date()
): ForecastDay[] {
  const today = localDateKey(now, tz)
  const keys = Array.from({ length: days }, (_, i) => addDaysKey(today, i))
  const counts = new Map(keys.map((k) => [k, 0]))
  for (const r of reviews) {
    const k = localDateKey(new Date(r.due), tz)
    const key = k < today ? today : k
    if (counts.has(key)) counts.set(key, counts.get(key)! + 1)
  }
  return keys.map((key) => ({ key, count: counts.get(key)! }))
}

function daysBetweenKeys(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000)
}

export type ExamPlan = {
  daysLeft: number
  unseen: number
  /** New cards/day needed to finish new material before the buffer. */
  requiredPerDay: number
  /** Date all new cards are introduced at the current pace, or null if pace is 0. */
  finishKey: string | null
  status: 'done' | 'on_track' | 'behind' | 'past'
}

export function examPlan(params: {
  examDate: string
  todayKey: string
  unseen: number
  newPerDay: number
}): ExamPlan {
  const { examDate, todayKey, unseen, newPerDay } = params
  const daysLeft = daysBetweenKeys(todayKey, examDate)
  const runway = Math.max(1, daysLeft - EXAM_BUFFER_DAYS)
  const requiredPerDay = unseen === 0 ? 0 : Math.ceil(unseen / runway)
  const finishKey = unseen === 0 ? todayKey : newPerDay > 0 ? addDaysKey(todayKey, Math.ceil(unseen / newPerDay)) : null

  let status: ExamPlan['status']
  if (daysLeft < 0) status = 'past'
  else if (unseen === 0) status = 'done'
  else if (newPerDay >= requiredPerDay && daysLeft > EXAM_BUFFER_DAYS) status = 'on_track'
  else status = 'behind'

  return { daysLeft, unseen, requiredPerDay, finishKey, status }
}

/**
 * Mean probability of recall on a future date if the user stopped
 * reviewing now. A floor, not a forecast: real reviews only raise it.
 */
export function projectedRecall(reviews: SrsState[], at: Date): number | null {
  let sum = 0
  let n = 0
  for (const r of reviews) {
    if (r.state === 'new' || !r.last_review) continue
    sum += retrievability(r, at)
    n++
  }
  return n === 0 ? null : sum / n
}
