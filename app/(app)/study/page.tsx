import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { seedCards } from '@/app/actions/seed'
import { getSubscription } from '@/lib/subscription'
import { loadStudyData, buildSession, MODALITY_LABELS, FREE_CARD_LIMIT } from '@/lib/srs-server'
import { CASE_TYPE_LABELS } from '@/lib/case-types'
import { isTroubleCard, localDateKey } from '@/lib/srs'
import { reviewForecast, examPlan, projectedRecall, EXAM_BUFFER_DAYS } from '@/lib/study-plan'
import type { CaseType } from '@/lib/supabase/types'
import { StudySettingsForm } from './StudySettingsForm'

export const dynamic = 'force-dynamic'

type Group = { id: string; name: string; href: string; total: number; due: number; fresh: number }

const card = 'bg-navy border border-[rgba(255,255,255,0.10)] rounded-2xl'
const sectionTitle = 'font-heading text-sm text-teal uppercase tracking-wider mb-4'

function weekday(key: string, i: number): string {
  if (i === 0) return 'Today'
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
}

function prettyDate(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

export default async function StudyPage() {
  try {
    await seedCards()
  } catch {
    /* already seeded or schema mismatch — non-fatal */
  }

  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const [sub, data] = await Promise.all([getSubscription(user.id), loadStudyData(user.id)])
  const now = new Date()
  const tz = data.profile.timezone
  const todayKey = localDateKey(now, tz)

  const today = buildSession(data, {}, 'standard', sub.isFree)
  const sessionSize = today.items.length
  const newToday = today.items.filter((i) => i.srs === null).length

  const reviewList = Array.from(data.reviews.values())
  const forecast = reviewForecast(reviewList, tz, 7, now)
  const peak = Math.max(1, ...forecast.map((f) => f.count))
  const trouble = reviewList.filter(isTroubleCard).length
  const unseen = data.cards.length - data.reviews.size

  // ── Exam plan ────────────────────────────────────────────────
  const exam = data.profile.examDate
    ? examPlan({ examDate: data.profile.examDate, todayKey, unseen, newPerDay: data.profile.newPerDay })
    : null
  const examRecall =
    data.profile.examDate && exam && exam.daysLeft >= 0
      ? projectedRecall(reviewList, new Date(`${data.profile.examDate}T12:00:00Z`))
      : null
  const coverage = data.cards.length ? data.reviews.size / data.cards.length : 0

  // ── Groups: modality when the taxonomy exists, decks otherwise ──
  const hasTaxonomy = data.cards.some((c) => c.modality)
  const groups: Group[] = []
  const bump = (g: Group, cardId: string) => {
    g.total++
    const r = data.reviews.get(cardId)
    if (!r) g.fresh++
    else if (new Date(r.due) <= now) g.due++
  }

  if (hasTaxonomy) {
    const byMod = new Map<string, Group>()
    for (const c of data.cards) {
      if (!c.modality) continue
      const g =
        byMod.get(c.modality) ??
        {
          id: c.modality,
          name: MODALITY_LABELS[c.modality] ?? c.modality,
          href: `/study/flashcards?modality=${c.modality}`,
          total: 0,
          due: 0,
          fresh: 0,
        }
      bump(g, c.id)
      byMod.set(c.modality, g)
    }
    groups.push(...Array.from(byMod.values()).sort((a, b) => b.total - a.total))
  } else {
    let deckNames = new Map<string, string>()
    try {
      const admin = createAdminClient()
      const { data: decks } = await admin.from('decks').select('id, name')
      deckNames = new Map((decks ?? []).map((d) => [d.id, d.name]))
    } catch {
      /* no decks table */
    }
    const byDeck = new Map<string, Group>()
    for (const c of data.cards) {
      if (!c.deckId) continue
      const g =
        byDeck.get(c.deckId) ??
        {
          id: c.deckId,
          name: deckNames.get(c.deckId) ?? 'Deck',
          href: `/study/flashcards?deck=${c.deckId}`,
          total: 0,
          due: 0,
          fresh: 0,
        }
      bump(g, c.id)
      byDeck.set(c.deckId, g)
    }
    groups.push(...Array.from(byDeck.values()).sort((a, b) => a.name.localeCompare(b.name)))
  }

  const caseCounts = new Map<string, number>()
  for (const c of data.cards) if (c.caseType) caseCounts.set(c.caseType, (caseCounts.get(c.caseType) ?? 0) + 1)

  return (
    <div className="space-y-8">
      {/* Header + primary action */}
      <div>
        <h1 className="font-heading text-3xl text-white">Study</h1>
        <p className="font-body text-sm text-muted mt-1">
          {today.dueTotal > 0
            ? `${today.dueTotal} review${today.dueTotal === 1 ? '' : 's'} due and ${newToday} new card${newToday === 1 ? '' : 's'} ready today.`
            : newToday > 0
              ? `Reviews are clear. ${newToday} new card${newToday === 1 ? '' : 's'} ready today.`
              : 'You are caught up for today.'}
        </p>
      </div>

      {sessionSize > 0 ? (
        <Link
          href="/study/flashcards"
          className="block bg-orange hover:bg-orange/90 text-white font-heading text-lg text-center rounded-2xl py-5 transition"
        >
          Start today&apos;s session ({sessionSize} card{sessionSize === 1 ? '' : 's'})
        </Link>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Link
            href="/study/flashcards?mode=extra"
            className={`${card} text-center py-4 font-heading text-white hover:border-orange/50 transition ${today.newBlockedByPlan || unseen === 0 ? 'pointer-events-none opacity-40' : ''}`}
          >
            Learn 10 more
          </Link>
          <Link href="/study/flashcards?mode=ahead" className={`${card} text-center py-4 font-heading text-white hover:border-teal/50 transition`}>
            Study ahead
          </Link>
        </div>
      )}

      {sub.isFree && (
        <p className="font-body text-xs text-muted -mt-4">
          Free plan: {Math.min(data.reviews.size, FREE_CARD_LIMIT)} of {FREE_CARD_LIMIT} cards in rotation. Reviews of
          those cards are always free.{' '}
          <Link href="/pricing" className="text-orange hover:underline">
            See plans
          </Link>
        </p>
      )}

      {/* Forecast */}
      <section>
        <h2 className={sectionTitle}>Next 7 days</h2>
        <div className={`${card} p-5`}>
          <div className="flex items-end gap-2 h-28">
            {forecast.map((f, i) => (
              <div key={f.key} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                <span className="font-heading text-xs text-white">{f.count || ''}</span>
                <div
                  className={`w-full rounded-md ${i === 0 ? 'bg-orange' : 'bg-teal/60'}`}
                  style={{ height: `${Math.max(4, (f.count / peak) * 100)}%`, opacity: f.count ? 1 : 0.25 }}
                />
                <span className="font-body text-[10px] text-muted">{weekday(f.key, i)}</span>
              </div>
            ))}
          </div>
          <p className="font-body text-xs text-muted mt-4">
            Reviews already scheduled, before any new cards you add. New cards raise these numbers for the next few days.
          </p>
        </div>
      </section>

      {/* Plan */}
      <section>
        <h2 className={sectionTitle}>Your plan</h2>
        <div className={`${card} p-5 space-y-5`}>
          {exam && exam.status !== 'past' && (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <p className="font-heading text-2xl text-white">{exam.daysLeft}</p>
                <p className="font-body text-xs text-muted">days to exam</p>
              </div>
              <div>
                <p className="font-heading text-2xl text-white">{Math.round(coverage * 100)}%</p>
                <p className="font-body text-xs text-muted">of library started</p>
              </div>
              <div>
                <p className="font-heading text-2xl text-white">
                  {examRecall === null ? '—' : `${Math.round(examRecall * 100)}%`}
                </p>
                <p className="font-body text-xs text-muted">recall on exam day if you stopped now</p>
              </div>
            </div>
          )}

          {exam && (
            <p className="font-body text-sm text-white/90 leading-relaxed">
              {exam.status === 'past' && 'Your exam date has passed. Clear it, or set your next target below.'}
              {exam.status === 'done' && 'Every card is in rotation. Keep up with daily reviews and your recall climbs into exam day.'}
              {exam.status === 'on_track' &&
                `On track. At ${data.profile.newPerDay} new cards a day you finish new material by ${prettyDate(exam.finishKey!)}, leaving the last ${EXAM_BUFFER_DAYS} days for review only.`}
              {exam.status === 'behind' &&
                `Behind pace. ${exam.unseen} cards remain unstarted. Finishing ${EXAM_BUFFER_DAYS} days before the exam takes about ${exam.requiredPerDay} new cards a day${exam.finishKey ? `; your current pace finishes ${prettyDate(exam.finishKey)}` : ''}.`}
            </p>
          )}

          {!exam && (
            <p className="font-body text-sm text-muted">
              Add your CNIM exam date and Calibrate paces new material so everything is learned two weeks before the test.
            </p>
          )}

          <StudySettingsForm
            newPerDay={data.profile.newPerDay}
            examDate={data.profile.examDate}
            suggestedPerDay={exam && exam.status === 'behind' ? exam.requiredPerDay : null}
          />
        </div>
      </section>

      {/* Trouble cards */}
      {trouble > 0 && (
        <Link href="/study/flashcards?mode=trouble" className={`${card} p-5 flex items-center justify-between hover:border-red/50 transition`}>
          <div>
            <p className="font-heading text-white">Trouble cards</p>
            <p className="font-body text-xs text-muted mt-0.5">
              {trouble} card{trouble === 1 ? '' : 's'} you have forgotten four or more times. Drill them, then rewrite what still won&apos;t stick.
            </p>
          </div>
          <span className="font-heading text-2xl text-red">{trouble}</span>
        </Link>
      )}

      {/* Browse */}
      {groups.length > 0 && (
        <section>
          <h2 className={sectionTitle}>{hasTaxonomy ? 'By modality' : 'By deck'}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {groups.map((g) => (
              <Link key={g.id} href={g.href} className={`${card} rounded-xl p-4 flex flex-col gap-2 hover:border-teal/50 transition`}>
                <p className="font-heading text-white text-base leading-tight">{g.name}</p>
                <div className="h-1 bg-dark rounded-full overflow-hidden">
                  <div className="h-full bg-teal" style={{ width: `${Math.round(((g.total - g.fresh) / Math.max(1, g.total)) * 100)}%` }} />
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-body text-xs text-muted">
                    {g.total - g.fresh}/{g.total} started
                  </span>
                  {g.due > 0 && (
                    <span className="font-body text-[10px] bg-orange/15 text-orange px-2 py-0.5 rounded-full">{g.due} due</span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {caseCounts.size > 0 && (
        <section>
          <h2 className={sectionTitle}>By case type</h2>
          <div className="flex flex-wrap gap-2">
            {Array.from(caseCounts.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([ct, n]) => (
                <Link
                  key={ct}
                  href={`/study/flashcards?case=${ct}`}
                  className="font-body text-xs text-white bg-navy border border-[rgba(255,255,255,0.10)] hover:border-teal/50 px-3 py-1.5 rounded-full transition"
                >
                  {CASE_TYPE_LABELS[ct as CaseType] ?? ct} <span className="text-muted">{n}</span>
                </Link>
              ))}
          </div>
        </section>
      )}
    </div>
  )
}
