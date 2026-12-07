// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyRating,
  newSrsState,
  rowToSrsState,
  previewIntervals,
  localDateKey,
  startOfLocalDay,
  localHour,
  type SrsState,
} from '../srs'
import { reviewForecast, examPlan } from '../study-plan'

const T0 = new Date('2026-03-01T14:00:00Z')

function study(s: SrsState, ratings: (1 | 2 | 3)[], start: Date) {
  let state = s
  let at = start
  const dues: number[] = []
  for (const r of ratings) {
    state = applyRating(state, r, at).next
    const due = new Date(state.due)
    dues.push(Math.round((due.getTime() - at.getTime()) / 60_000))
    at = due
  }
  return { state, dues }
}

test('Got it graduates a new card out of learning (regression: 10-minute loop)', () => {
  const { state, dues } = study(newSrsState(T0), [3, 3, 3, 3], T0)
  assert.equal(dues[0], 10, 'first Got it -> 10 min learning step')
  assert.ok(dues[1] >= 1440, `second Got it should graduate to >= 1 day, got ${dues[1]} min`)
  assert.ok(dues[3] > dues[2], 'intervals keep growing')
  assert.equal(state.state, 'review')
})

test('pre-migration learning rows resume on step 1, not step 0', () => {
  const legacy = rowToSrsState({
    due: T0.toISOString(),
    stability: 2.3,
    difficulty: 2.1,
    elapsed_days: 0,
    scheduled_days: 0,
    reps: 3,
    lapses: 0,
    state: 'learning',
    last_review: new Date(T0.getTime() - 600_000).toISOString(),
  })
  assert.equal(legacy.learning_steps, 1)
  const { next } = applyRating(legacy, 3, T0)
  assert.equal(next.state, 'review', 'next Got it graduates the stuck card')
})

test('Missed it on a mature card relearns within minutes and counts a lapse', () => {
  const { state } = study(newSrsState(T0), [3, 3, 3], T0)
  const at = new Date(state.due)
  const { next } = applyRating(state, 1, at)
  assert.equal(next.state, 'relearning')
  assert.equal(next.lapses, 1)
  assert.ok(new Date(next.due).getTime() - at.getTime() <= 20 * 60_000)
})

test('interval preview is ordered Missed < Almost <= Got it', () => {
  const { state } = study(newSrsState(T0), [3, 3], T0)
  const at = new Date(state.due)
  const p = previewIntervals(state, at)
  const mins = (s: string) => {
    const [n, u] = s.replace('< ', '').split(' ')
    const k: Record<string, number> = { min: 1, hr: 60, day: 1440, days: 1440, mo: 43776, yr: 525600 }
    return Number(n) * (k[u] ?? 1)
  }
  assert.ok(mins(p[1]) < mins(p[2]))
  assert.ok(mins(p[2]) <= mins(p[3]))
})

test('local day boundaries follow the user zone', () => {
  // 03:30 UTC on Mar 2 is still Mar 1 in New York.
  const at = new Date('2026-03-02T03:30:00Z')
  assert.equal(localDateKey(at, 'America/New_York'), '2026-03-01')
  assert.equal(localDateKey(at, 'UTC'), '2026-03-02')
  assert.equal(startOfLocalDay(at, 'America/New_York').toISOString(), '2026-03-01T05:00:00.000Z')
  assert.equal(localHour(at, 'America/New_York'), 22)
  // DST: Mar 8 2026 begins EDT (UTC-4)
  assert.equal(startOfLocalDay(new Date('2026-03-09T12:00:00Z'), 'America/New_York').toISOString(), '2026-03-09T04:00:00.000Z')
})

test('forecast folds overdue into today', () => {
  const f = reviewForecast(
    [{ due: '2026-02-20T00:00:00Z' }, { due: '2026-03-01T20:00:00Z' }, { due: '2026-03-03T15:00:00Z' }],
    'America/New_York',
    7,
    T0
  )
  assert.equal(f[0].count, 2)
  assert.equal(f[2].count, 1)
})

test('exam plan paces new cards to finish 14 days early', () => {
  const p = examPlan({ examDate: '2026-05-01', todayKey: '2026-03-01', unseen: 460, newPerDay: 5 })
  assert.equal(p.daysLeft, 61)
  assert.equal(p.requiredPerDay, 10)
  assert.equal(p.status, 'behind')
  const ok = examPlan({ examDate: '2026-05-01', todayKey: '2026-03-01', unseen: 460, newPerDay: 10 })
  assert.equal(ok.status, 'on_track')
})
