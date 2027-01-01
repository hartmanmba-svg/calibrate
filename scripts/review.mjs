#!/usr/bin/env node
// Joe's review queue. Run it yourself: node scripts/review.mjs
import { execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'

const HOME = 'hartmanmba-svg/decisions'
const REVIEWERS = ['hartmanmba-svg']
const OVERDUE_DAYS = 7

if (!process.stdin.isTTY) { console.error('review: run this in your own terminal.'); process.exit(1) }
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim()
const me = gh('api', 'user', '--jq', '.login')
if (!REVIEWERS.includes(me)) { console.error(`review: ${me} is not a reviewer.`); process.exit(1) }

const has = (d, label) => d.labels.some((l) => l.name === label)
const oneWay = (d) => !/\*\*Door:\*\*\s*two-way/i.test(d.body)
const age = (d) => Math.floor((Date.now() - new Date(d.createdAt)) / 864e5)

const queue = JSON.parse(gh('issue', 'list', '-R', HOME, '--label', 'decision', '--state', 'open',
  '--limit', '500', '--json', 'number,title,body,labels,createdAt,url'))
  .filter((d) => !has(d, 'superseded'))
  .sort((a, b) => oneWay(b) - oneWay(a) || age(b) - age(a))

if (!queue.length) { console.log('Nothing to review.'); process.exit(0) }

const rl = createInterface({ input: process.stdin, output: process.stdout })
for (const [i, d] of queue.entries()) {
  const undecided = has(d, 'undecided')
  const flags = [oneWay(d) ? 'ONE-WAY' : 'two-way', `${age(d)}d`,
    !oneWay(d) && age(d) > OVERDUE_DAYS ? 'OVERDUE' : '', undecided ? 'UNDECIDED' : ''].filter(Boolean)
  console.log(`\n[${i + 1}/${queue.length}] #${d.number} ${flags.join(' | ')}\n${d.title}\n${d.url}\n\n${d.body}\n`)

  const keys = undecided ? 'c s x' : 'a r c s x'
  let key = ''
  while (!keys.split(' ').includes(key)) {
    key = (await rl.question(`${undecided ? '' : '[a]pprove [r]evert '}[c]omment [s]kip e[x]it > `)).trim().toLowerCase()
  }
  if (key === 'x') break
  if (key === 's') continue
  let note = ''
  if (key !== 'a') {
    note = (await rl.question(key === 'r' ? 'Why revert? ' : 'Comment: ')).trim()
    if (!note) { console.log('Empty, skipped.'); continue }
  }
  const n = String(d.number)
  const body = key === 'a' ? 'Reviewed: approve' : key === 'r' ? `Reviewed: revert\n\n${note}` : note
  gh('issue', 'comment', n, '-R', HOME, '--body', body)
  if (key === 'a') {
    const stamp = `@${me} on ${new Date().toLocaleDateString('en-CA')}`
    const next = d.body.replace(/(\*\*Reviewed by:\*\*[ \t]*)([^\r\n]*)/, (_, label, who) =>
      label + (/nobody yet/i.test(who) ? stamp : `${who}, ${stamp}`))
    if (next !== d.body) gh('issue', 'edit', n, '-R', HOME, '--body', next)
    gh('issue', 'close', n, '-R', HOME)
  }
  console.log('Saved.')
}
rl.close()
