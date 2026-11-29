'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { processReview, saveTimezone } from '@/app/actions/review'
import { enqueueReview, getAllQueuedReviews, clearQueuedReview } from '@/lib/idb'
import {
  applyRating,
  newSrsState,
  previewIntervals,
  type CalibrateRating,
  type SrsState,
} from '@/lib/srs'
import { BADGE_DEFINITIONS } from '@/lib/badges'
import type { SessionMode } from '@/lib/srs-server'

// ----------------------------------------------------------------
// Types
// ----------------------------------------------------------------

export type SessionCard = {
  cardId: string
  front: string
  back: string
  explanation: string | null
  labels: string[]
  /** null = never studied */
  srs: SrsState | null
}

type QueueItem = SessionCard & { key: string; attempt: number }

type Answer = { cardId: string; front: string; rating: CalibrateRating; attempt: number }

type Toast = { id: number; text: string; tone: 'xp' | 'badge' | 'level' }

// ----------------------------------------------------------------
// Constants
// ----------------------------------------------------------------

const RATINGS = [
  { rating: 1 as const, label: 'Missed it', key: '1', classes: 'bg-red/15 border-red/40 hover:bg-red/25 text-red' },
  { rating: 2 as const, label: 'Almost', key: '2', classes: 'bg-gold/10 border-gold/40 hover:bg-gold/20 text-gold' },
  { rating: 3 as const, label: 'Got it', key: '3', classes: 'bg-green/15 border-green/40 hover:bg-green/25 text-green' },
]

/** Cards scheduled within this window come back later in the same session. */
const REQUEUE_WINDOW_MS = 20 * 60_000
/** Cards to show before a re-queued card returns. */
const REQUEUE_GAP = 4
const MAX_ATTEMPTS = 4

const BADGE_LABEL = new Map(BADGE_DEFINITIONS.map((b) => [b.key as string, `${b.icon} ${b.label}`]))

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return 'America/New_York'
  }
}

function newNonce(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// ----------------------------------------------------------------
// Completion screen
// ----------------------------------------------------------------

function CompletionScreen({
  answers,
  xp,
  syncing,
  savedOffline,
  againHref,
}: {
  answers: Answer[]
  xp: number
  syncing: number
  savedOffline: boolean
  againHref: string
}) {
  const first = answers.filter((a) => a.attempt === 0)
  const counts = { 1: 0, 2: 0, 3: 0 } as Record<CalibrateRating, number>
  first.forEach((a) => counts[a.rating]++)
  const accuracy = first.length ? Math.round((counts[3] / first.length) * 100) : 0
  const missed = first.filter((a) => a.rating !== 3)

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      className="flex flex-col gap-6 max-w-md mx-auto py-8"
    >
      <div className="text-center">
        <h2 className="font-heading text-3xl text-white">Session complete</h2>
        <p className="font-body text-muted text-sm mt-1">
          {first.length} card{first.length === 1 ? '' : 's'} · {accuracy}% recalled on first try
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-navy border border-[rgba(255,255,255,0.10)] rounded-2xl py-4 text-center">
          <p className="font-heading text-3xl text-orange">+{xp}</p>
          <p className="font-body text-muted text-xs mt-1">
            XP{syncing > 0 ? ` · ${syncing} syncing` : ''}
          </p>
        </div>
        <div className="bg-navy border border-[rgba(255,255,255,0.10)] rounded-2xl py-4 text-center">
          <p className="font-heading text-3xl text-teal">{accuracy}%</p>
          <p className="font-body text-muted text-xs mt-1">first-try recall</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {RATINGS.map(({ rating, label, classes }) => (
          <div key={rating} className={`border rounded-xl py-3 text-center ${classes}`}>
            <p className="font-heading text-2xl">{counts[rating]}</p>
            <p className="font-body text-xs opacity-80">{label}</p>
          </div>
        ))}
      </div>

      {savedOffline && (
        <p className="font-body text-xs text-gold bg-gold/10 border border-gold/30 rounded-xl px-4 py-3">
          Some reviews were saved on this device and will sync when you reconnect.
        </p>
      )}

      {missed.length > 0 && (
        <div className="bg-navy border border-[rgba(255,255,255,0.10)] rounded-2xl p-4">
          <p className="font-heading text-sm text-teal uppercase tracking-wider mb-3">
            Worth another look
          </p>
          <ul className="space-y-2">
            {missed.slice(0, 8).map((a) => (
              <li key={a.cardId} className="font-body text-sm text-white/90 leading-snug flex gap-2">
                <span className={a.rating === 1 ? 'text-red' : 'text-gold'}>●</span>
                <span>{a.front}</span>
              </li>
            ))}
          </ul>
          <p className="font-body text-xs text-muted mt-3">
            These are scheduled to come back sooner. No extra action needed.
          </p>
        </div>
      )}

      <div className="flex gap-3">
        <Link
          href="/study"
          className="flex-1 bg-navy border border-[rgba(255,255,255,0.10)] hover:border-white/20 text-white font-heading py-3 rounded-xl transition text-center"
        >
          Study hub
        </Link>
        <a
          href={againHref}
          className="flex-1 bg-orange hover:bg-orange/90 text-white font-heading py-3 rounded-xl transition text-center"
        >
          Keep going
        </a>
      </div>
    </motion.div>
  )
}

// ----------------------------------------------------------------
// Session
// ----------------------------------------------------------------

export function FlashcardSession({
  cards,
  mode,
  scopeLabel,
  newBlockedByPlan,
  againHref,
}: {
  cards: SessionCard[]
  mode: SessionMode
  scopeLabel: string | null
  newBlockedByPlan: boolean
  againHref: string
}) {
  const [queue, setQueue] = useState<QueueItem[]>(() =>
    cards.map((c) => ({ ...c, key: `${c.cardId}:0`, attempt: 0 }))
  )
  const [pos, setPos] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [answers, setAnswers] = useState<Answer[]>([])
  const [xp, setXp] = useState(0)
  const [pending, setPending] = useState(0)
  const [offline, setOffline] = useState(false)
  const [savedOffline, setSavedOffline] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])

  const tz = useMemo(browserTimeZone, [])
  const syncChain = useRef<Promise<void>>(Promise.resolve())
  const answeredCount = useRef(0)

  const done = pos >= queue.length
  const current = done ? null : queue[pos]

  // ── Toasts ───────────────────────────────────────────────────
  const toast = useCallback((text: string, tone: Toast['tone']) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2200)
  }, [])

  // ── Offline queue drain ──────────────────────────────────────
  const drain = useCallback(async () => {
    try {
      const queued = await getAllQueuedReviews()
      for (const r of queued) {
        if (!navigator.onLine) break
        try {
          await processReview(r.card_id, r.rating, {
            nonce: r.nonce,
            reviewedAt: r.reviewed_at,
            timezone: r.timezone ?? tz,
          })
          await clearQueuedReview(r.id!)
        } catch {
          break
        }
      }
    } catch {
      // IndexedDB unavailable (private mode) — nothing queued to drain
    }
  }, [tz])

  useEffect(() => {
    setOffline(!navigator.onLine)
    const on = () => {
      setOffline(false)
      void drain()
    }
    const off = () => setOffline(true)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    if (navigator.onLine) void drain()

    try {
      if (localStorage.getItem('calibrate-tz') !== tz) {
        void saveTimezone(tz).then(() => localStorage.setItem('calibrate-tz', tz)).catch(() => {})
      }
    } catch {
      // storage blocked — the timezone also travels with every review
    }

    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [drain, tz])

  // ── Background sync: strictly ordered so a re-queued card's second
  //    review always lands after its first. The UI never waits on it.
  const sync = useCallback(
    (cardId: string, rating: CalibrateRating, reviewedAt: string) => {
      const nonce = newNonce()
      const sessionCount = ++answeredCount.current
      setPending((n) => n + 1)

      const saveLocally = async () => {
        setSavedOffline(true)
        try {
          await enqueueReview({ card_id: cardId, rating, reviewed_at: reviewedAt, nonce, timezone: tz })
        } catch {
          // Storage unavailable: nothing more we can do without blocking the user.
        }
      }

      syncChain.current = syncChain.current.then(async () => {
        try {
          if (!navigator.onLine) {
            await saveLocally()
            return
          }
          let result
          try {
            result = await processReview(cardId, rating, { nonce, reviewedAt, timezone: tz, sessionCount })
          } catch {
            // One retry for transient failures (cold start, flaky network)
            await new Promise((r) => setTimeout(r, 800))
            result = await processReview(cardId, rating, { nonce, reviewedAt, timezone: tz, sessionCount })
          }
          if (result.applied) {
            setXp((x) => x + result.xpEarned)
            toast(`+${result.xpEarned} XP`, 'xp')
            if (result.newLevel > result.oldLevel) toast(`Level ${result.newLevel}`, 'level')
            for (const b of result.earnedBadges) toast(BADGE_LABEL.get(b) ?? 'New badge', 'badge')
          }
        } catch {
          await saveLocally()
        } finally {
          setPending((n) => n - 1)
        }
      })
    },
    [toast, tz]
  )

  // ── Rating ───────────────────────────────────────────────────
  const rate = useCallback(
    (rating: CalibrateRating) => {
      if (!current || !revealed) return
      const now = new Date()
      const prev = current.srs ?? newSrsState(now)
      const { next } = applyRating(prev, rating, now)

      sync(current.cardId, rating, now.toISOString())
      setAnswers((a) => [...a, { cardId: current.cardId, front: current.front, rating, attempt: current.attempt }])

      const comesBackSoon = new Date(next.due).getTime() - now.getTime() <= REQUEUE_WINDOW_MS
      if (comesBackSoon && current.attempt + 1 < MAX_ATTEMPTS) {
        setQueue((q) => {
          const copy = q.slice()
          const at = Math.min(copy.length, pos + 1 + REQUEUE_GAP)
          copy.splice(at, 0, {
            ...current,
            srs: next,
            attempt: current.attempt + 1,
            key: `${current.cardId}:${current.attempt + 1}`,
          })
          return copy
        })
      }

      setRevealed(false)
      setPos((p) => p + 1)
    },
    [current, revealed, pos, sync]
  )

  // ── Keyboard: Space/Enter reveals, 1/2/3 rate ────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault()
        setRevealed(true)
      } else if (revealed && (e.key === '1' || e.key === '2' || e.key === '3')) {
        e.preventDefault()
        rate(Number(e.key) as CalibrateRating)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [revealed, rate])

  const intervals = useMemo(
    () => (current && revealed ? previewIntervals(current.srs ?? newSrsState(new Date()), new Date()) : null),
    [current, revealed]
  )

  if (done) {
    return (
      <CompletionScreen
        answers={answers}
        xp={xp}
        syncing={pending}
        savedOffline={savedOffline}
        againHref={againHref}
      />
    )
  }

  const uniqueTotal = cards.length
  const uniqueDone = new Set(answers.map((a) => a.cardId)).size
  const progress = Math.round((pos / queue.length) * 100)
  const isNew = current!.srs === null
  const isRelearn = current!.attempt > 0

  return (
    <div className="flex flex-col gap-5 max-w-2xl mx-auto">
      <AnimatePresence>
        {offline && (
          <motion.p
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="font-body text-xs text-gold bg-gold/10 border border-gold/30 rounded-xl px-4 py-2.5"
          >
            Offline. Reviews save on this device and sync when you reconnect.
          </motion.p>
        )}
      </AnimatePresence>

      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          {mode !== 'standard' && (
            <span className="font-body text-xs text-gold bg-gold/10 border border-gold/30 px-2 py-0.5 rounded-full">
              {mode === 'ahead' ? 'Study ahead' : mode === 'trouble' ? 'Trouble cards' : 'Extra new cards'}
            </span>
          )}
          {scopeLabel && (
            <span className="font-body text-xs text-teal bg-teal/10 border border-teal/20 px-2 py-0.5 rounded-full">
              {scopeLabel}
            </span>
          )}
          <span className="font-body text-xs text-muted">
            {Math.min(uniqueDone + 1, uniqueTotal)} / {uniqueTotal}
          </span>
        </div>
        <Link href="/study" className="font-body text-xs text-muted hover:text-white transition">
          End session
        </Link>
      </div>

      <div className="h-1.5 bg-dark rounded-full overflow-hidden">
        <motion.div className="h-full bg-teal rounded-full" animate={{ width: `${progress}%` }} transition={{ duration: 0.3 }} />
      </div>

      {/* Card */}
      <AnimatePresence mode="wait">
        <motion.div
          key={current!.key}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -14 }}
          transition={{ duration: 0.18 }}
          className="bg-navy rounded-2xl border border-[rgba(255,255,255,0.10)] overflow-hidden"
        >
          <div className="flex gap-2 px-6 pt-5 flex-wrap">
            {current!.labels.map((l) => (
              <span key={l} className="font-body text-[11px] text-teal bg-teal/10 border border-teal/20 px-2 py-0.5 rounded-full uppercase tracking-wide">
                {l}
              </span>
            ))}
            {isNew && (
              <span className="font-body text-[11px] text-orange bg-orange/10 border border-orange/20 px-2 py-0.5 rounded-full">
                New
              </span>
            )}
            {isRelearn && (
              <span className="font-body text-[11px] text-gold bg-gold/10 border border-gold/30 px-2 py-0.5 rounded-full">
                Second look
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setRevealed(true)}
            disabled={revealed}
            className="block w-full text-left px-6 pt-5 pb-7 disabled:cursor-default"
          >
            <p className="font-body text-xs text-muted uppercase tracking-widest mb-3">Question</p>
            <p className="font-heading text-xl text-white leading-snug">{current!.front}</p>
          </button>

          <AnimatePresence>
            {revealed && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} transition={{ duration: 0.2 }}>
                <div className="border-t border-[rgba(255,255,255,0.10)] mx-6" />
                <div className="px-6 py-6">
                  <p className="font-body text-xs text-muted uppercase tracking-widest mb-3">Answer</p>
                  <p className="font-heading text-xl text-teal leading-snug">{current!.back}</p>
                  {current!.explanation && (
                    <p className="font-body text-sm text-muted mt-4 leading-relaxed">{current!.explanation}</p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </AnimatePresence>

      {/* Actions */}
      {!revealed ? (
        <button
          onClick={() => setRevealed(true)}
          className="w-full bg-orange hover:bg-orange/90 text-white font-heading text-lg rounded-xl py-4 transition"
        >
          Reveal answer
          <span className="hidden sm:inline font-body text-xs opacity-70 ml-2">space</span>
        </button>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          {RATINGS.map(({ rating, label, key, classes }) => (
            <button
              key={rating}
              onClick={() => rate(rating)}
              className={`flex flex-col items-center gap-1 border rounded-xl py-4 px-2 transition ${classes}`}
            >
              <span className="font-heading text-base">{label}</span>
              <span className="font-body text-xs opacity-75">{intervals?.[rating]}</span>
              <span className="hidden sm:inline font-body text-[10px] opacity-50">{key}</span>
            </button>
          ))}
        </div>
      )}

      {newBlockedByPlan && pos === 0 && (
        <p className="font-body text-xs text-muted text-center">
          You&apos;re reviewing your 20 free-plan cards.{' '}
          <Link href="/pricing" className="text-orange hover:underline">
            Upgrade
          </Link>{' '}
          to add the full library.
        </p>
      )}

      {/* Toasts */}
      <div className="fixed bottom-24 right-4 flex flex-col gap-2 pointer-events-none z-50">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 40 }}
              className={`bg-navy border rounded-xl px-4 py-2.5 shadow-lg font-heading text-sm ${
                t.tone === 'badge' ? 'border-gold/40 text-gold' : t.tone === 'level' ? 'border-teal/40 text-teal' : 'border-orange/30 text-orange'
              }`}
            >
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}
