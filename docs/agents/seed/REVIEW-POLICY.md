# Review Policy

Who reviews which decisions, and whether the review blocks the merge or comes after it.

## Default

- Every decision: @hartmanmba-svg reviews it.
- One-way doors: review **blocks** the merge.
- Two-way doors: review may come **after** the merge, within 7 days.

## repo/calibrate

Merging to `main` deploys to users, so treat merge as release.

Review **blocks** the merge, whatever door the author declared, when the PR touches:

- database schema, RLS or seed data (`supabase/`)
- auth and access (`middleware.ts`, `app/auth/`, `app/(auth)/`, `lib/supabase/`)
- money (`app/api/stripe/`, `lib/stripe.ts`, `lib/subscription.ts`)
- spaced-repetition scheduling (`app/actions/review.ts`)
- public profiles (`app/p/`, `app/api/p/`)
- dependencies (`package.json`)
- the gate itself (`.claude/`, `scripts/review.mjs`)

Also blocking by judgment: any change to clinical content that an exam candidate would learn as
fact, and any change to price or what the free tier includes.

## Merging

- An agent may merge once the blocking reviews are done and checks pass.
- `Decisions: none` is not accepted on the paths above. If a fix there truly carries no
  decision, Joe merges it himself.
