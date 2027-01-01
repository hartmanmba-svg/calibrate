#!/usr/bin/env node
// PreToolUse hook: refuses merges and pushes to main that skip decision review.
// A tripwire for a cooperative agent, not a security boundary.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const HOME = 'hartmanmba-svg/decisions'
const REPO_LABEL = 'repo/calibrate'
const REVIEWERS = ['hartmanmba-svg']
const BLOCKING = [/^supabase\//, /^middleware\.ts$/, /^app\/auth\//, /^app\/\(auth\)\//, /^lib\/supabase\//,
  /^app\/api\/stripe\//, /^lib\/(stripe|subscription)\.ts$/, /^app\/actions\/review\.ts$/,
  /^app\/p\//, /^app\/api\/p\//, /^package\.json$/, /^\.claude\//,
  /^scripts\/review\.mjs$/]

const deny = (why) => { console.error(`merge-gate: ${why}`); process.exit(2) }
const run = (bin, args) => execFileSync(bin, args, { encoding: 'utf8' }).trim()

try {
  const command = JSON.parse(readFileSync(0, 'utf8')).tool_input?.command ?? ''

  for (const [, rest] of command.matchAll(/\bgit\b[^;&|\n]*?\bpush\b([^;&|\n]*)/g)) {
    const words = rest.trim().split(/\s+/).filter((w) => w && !w.startsWith('-'))
    const refs = words.slice(1)
    const current = () => run('git', ['branch', '--show-current'])
    const targets = refs.length ? refs.map((r) => r.split(':').pop().replace(/["']/g, '')) : [current()]
    if (/--(all|mirror)\b/.test(rest) || targets.some((t) => /^(refs\/heads\/)?\+?(main|master)$/.test(t === 'HEAD' ? current() : t)))
      deny('no direct pushes to main. Push a branch and open a PR.')
  }

  if (/\bgh\s+(issue|pr|api)\b[\s\S]*\bReviewed:\s*(approve|revert)\b/i.test(command) && /\bcomment|\s(-f|-F|--field|--raw-field)\s/.test(command))
    deny('verdicts are Joe\'s. He runs scripts/review.mjs.')
  if (/(^|[;&|]\s*)(node\s+|\.\/)\S*scripts\/review\.mjs/.test(command)) deny('the reviewer is Joe\'s to run.')

  if (/\bgh\s+api\b[^;&|\n]*\/merge\b/.test(command)) deny('merge with `gh pr merge`, not the API.')
  const merges = [...command.matchAll(/\bgh\s+pr\s+merge\b([^;&|\n]*)/g)]
  if (!merges.length) process.exit(0)
  if (merges.length > 1) deny('one merge per command.')
  const args = merges[0][1].trim().split(/\s+/).filter(Boolean)
  if (args.some((a) => a === '-R' || a.startsWith('--repo'))) deny('run the merge from inside the repo, without --repo.')
  const target = args[0] && !args[0].startsWith('-') ? [args[0]] : []
  if (!target.length && args.length) deny('put the PR number first: gh pr merge <n> [flags].')

  const pr = JSON.parse(run('gh', ['pr', 'view', ...target, '--json', 'body,files']))
  const strict = pr.files.length >= 100 || pr.files.some((f) => BLOCKING.some((re) => re.test(f.path)))
  const line = pr.body.match(/^Decisions:\s*(.+)$/im)?.[1].trim()
  if (!line) deny('PR body has no `Decisions:` line.')
  if (/^none\.?$/i.test(line)) {
    if (strict) deny('this PR touches a blocking path, so `Decisions: none` is not accepted.')
    process.exit(0)
  }
  const ids = [...line.matchAll(/#(\d+)/g)].map((m) => m[1])
  if (!line.includes(HOME) || !ids.length) deny(`list decisions as ${HOME}#12, #15.`)

  for (const id of ids) {
    const issue = JSON.parse(run('gh', ['issue', 'view', id, '-R', HOME, '--json', 'body,labels,comments']))
    const labels = issue.labels.map((l) => l.name)
    if (!labels.includes('decision') || !labels.includes(REPO_LABEL)) deny(`#${id} is not a ${REPO_LABEL} decision.`)
    if (labels.includes('superseded') || labels.includes('undecided')) deny(`#${id} is superseded or undecided.`)
    const verdicts = issue.comments
      .filter((c) => REVIEWERS.includes(c.author.login))
      .map((c) => c.body.match(/^Reviewed:\s*(approve|revert)\b/i)?.[1].toLowerCase())
      .filter(Boolean)
    const latest = verdicts.at(-1)
    if (latest === 'revert') deny(`#${id} was marked revert.`)
    const oneWay = !/\*\*Door:\*\*\s*two-way/i.test(issue.body)
    if ((strict || oneWay) && latest !== 'approve') deny(`#${id} needs "Reviewed: approve" from ${REVIEWERS.join(' or ')} before merge.`)
  }
} catch (err) {
  deny(`could not verify, so refusing. ${err.message}`)
}
