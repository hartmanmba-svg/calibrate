import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getSubscription } from '@/lib/subscription'
import { UpgradePrompt } from '@/components/UpgradePrompt'
import {
  loadStudyData,
  buildSession,
  MODALITY_LABELS,
  FREE_CARD_LIMIT,
  type SessionMode,
} from '@/lib/srs-server'
import { CASE_TYPE_LABELS } from '@/lib/case-types'
import { formatInterval } from '@/lib/srs'
import type { CaseType } from '@/lib/supabase/types'
import { FlashcardSession, type SessionCard } from './FlashcardSession'

export const dynamic = 'force-dynamic'

type Search = {
  deck?: string
  modality?: string
  case?: string
  mode?: string
}

const MODES: SessionMode[] = ['standard', 'ahead', 'trouble', 'extra']

function qs(params: Record<string, string | undefined | null>): string {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v)
  const s = u.toString()
  return s ? `?${s}` : ''
}

export default async function FlashcardsPage({ searchParams }: { searchParams: Search }) {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const mode: SessionMode = MODES.includes(searchParams.mode as SessionMode)
    ? (searchParams.mode as SessionMode)
    : 'standard'
  const filter = {
    modality: searchParams.modality ?? null,
    caseType: searchParams.case ?? null,
    deckId: searchParams.deck ?? null,
  }

  const [sub, data] = await Promise.all([getSubscription(user.id), loadStudyData(user.id)])
  const plan = buildSession(data, filter, mode, sub.isFree)

  const scopeLabel =
    (filter.modality && (MODALITY_LABELS[filter.modality] ?? filter.modality)) ||
    (filter.caseType && (CASE_TYPE_LABELS[filter.caseType as CaseType] ?? filter.caseType)) ||
    null

  const cards: SessionCard[] = plan.items.map(({ card, srs }) => ({
    cardId: card.id,
    front: card.front,
    back: card.back,
    explanation: card.explanation,
    labels: card.labels,
    srs,
  }))

  if (cards.length === 0) {
    const filterQs = { modality: filter.modality, case: filter.caseType, deck: filter.deckId }
    const now = new Date()
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center gap-5 max-w-md mx-auto">
        <h2 className="font-heading text-3xl text-white">
          {mode === 'trouble' ? 'No trouble cards' : 'All caught up'}
        </h2>
        <p className="font-body text-muted text-sm">
          {mode === 'trouble'
            ? 'No card in this set has been forgotten four or more times. Nice.'
            : plan.nextDueAt
              ? `Your next review comes due in ${formatInterval(new Date(plan.nextDueAt), now)}. Reviewing on schedule beats cramming.`
              : 'Nothing is scheduled in this set yet.'}
        </p>

        {plan.newBlockedByPlan && (
          <UpgradePrompt
            feature="Unlimited new cards"
            description={`The free plan includes ${FREE_CARD_LIMIT} cards. You can keep reviewing them forever; upgrade to unlock the full library.`}
          />
        )}

        <div className="flex flex-col gap-3 w-full">
          {!plan.newBlockedByPlan && plan.newRemainingInPool > 0 && mode !== 'extra' && (
            <Link
              href={`/study/flashcards${qs({ ...filterQs, mode: 'extra' })}`}
              className="bg-orange hover:bg-orange/90 text-white font-heading py-3 rounded-xl transition"
            >
              Learn 10 more new cards
            </Link>
          )}
          <Link
            href={`/study/flashcards${qs({ ...filterQs, mode: 'ahead' })}`}
            className="bg-navy border border-[rgba(255,255,255,0.10)] hover:border-teal/50 text-white font-heading py-3 rounded-xl transition"
          >
            Study ahead
          </Link>
          <Link href="/study" className="font-body text-sm text-muted hover:text-white transition">
            Back to Study
          </Link>
        </div>
      </div>
    )
  }

  return (
    <FlashcardSession
      cards={cards}
      mode={mode}
      scopeLabel={scopeLabel}
      newBlockedByPlan={plan.newBlockedByPlan}
      againHref={`/study/flashcards${qs({ modality: filter.modality, case: filter.caseType, deck: filter.deckId })}`}
    />
  )
}
