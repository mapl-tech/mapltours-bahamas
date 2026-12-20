/**
 * The referral partners' weekly news, only when there is some, and monthly
 * statement. Pure: lib/referrals/digest-run reads the rows and sends, and
 * tests/unit/referral-digest.spec.tsx holds this file to every case.
 *
 * Every figure comes from lib/referrals/ledger (composeEarnings and
 * composeReferrerView), the same composition the referral page, the admin
 * page and the payout run use, so an email can never disagree with the page.
 *
 * The weekly news goes on Mondays, only to an active partner with something
 * new since the last news email: a booking made with one of their codes, a
 * commission now earned, one on hold because the guest asked for a refund,
 * one that counts again, or a booking not counted. What counts as new is
 * found by comparing each booking's status with the status the last news
 * email recorded (referral_events, kind news_sent), never by a time window,
 * so a missed week is told the next time and nothing is told twice. Money
 * paid or on its way is left out: the payout email tells that.
 *
 * The monthly statement goes on the 1st (caught up to the 7th), once per
 * partner and month (kind statement_sent): the bookings made with their codes
 * in the month just ended, what was paid in it and today, and what is still
 * coming. A partner with none of those gets nothing. On a day a partner gets
 * a statement they get no news; it waits for the next Monday.
 *
 * Privacy, as on the page: the trip, its days, the code, what the guest paid
 * and the commission. Never a guest's name, email, phone, hotel, flight or
 * booking reference.
 */

import { localDay } from '@/lib/payouts/business-days'
import type { ReferrerRow } from './access'
import { composeEarnings, composeReferrerView, type EarningView, type EventRow, type LedgerRows, type ReferrerView } from './ledger'
import { dayText, MIN_PAYOUT_USD, usd, type EarningStatus } from './rules'

/** Monday, on the local calendar. */
export const NEWS_WEEKDAY = 1
/** Statements go on the 1st; a run that missed it catches up until the 7th. */
export const STATEMENT_LAST_DAY = 7
/** A partner's first news email tells the bookings made in the last 7 days. */
export const FIRST_NEWS_DAYS = 7

export type NewsKind = 'booked' | 'earned' | 'counts_again' | 'on_hold' | 'not_counted'

export interface DigestLine {
  what: string
  days: string
  code: string
  guestPaid: string
  commission: string
  /** One sentence: what happened and what it means for the partner. */
  sentence: string
  /** Not earned: the amount is shown struck. */
  struck: boolean
}

export interface NewsLine extends DigestLine {
  kind: NewsKind
}

export interface ComingBlock {
  totalCents: number
  total: string
  sentence: string
  /** No Wise account yet: the email's button says so. */
  needsAccount: boolean
}

type Who = Pick<ReferrerRow, 'id' | 'name' | 'email'>

export interface NewsPlan {
  referrer: Who
  lines: NewsLine[]
  coming: ComingBlock | null
  subject: string
  preheader: string
  /** Every one of the partner's bookings and its status now: what this email tells, recorded for the next one. */
  statuses: Record<string, EarningStatus>
  key: string
}

export interface StatementPlan {
  referrer: Who
  /** "2026-11" */
  month: string
  /** "November", or "December 2026" in another year. */
  monthLabel: string
  lines: DigestLine[]
  bookings: number
  commissionCents: number
  paidInMonthCents: number
  sentTodayCents: number
  coming: ComingBlock | null
  subject: string
  preheader: string
  key: string
}

export interface DigestPlan {
  today: string
  weekly: boolean
  /** The month a statement is due for, when one is. */
  month: string | null
  news: NewsPlan[]
  statements: StatementPlan[]
}

const COUNTED: EarningStatus[] = ['paid', 'sending', 'ready', 'upcoming', 'held', 'check']
const OPEN: EarningStatus[] = ['upcoming', 'ready', 'held', 'check']

/* ── Days ────────────────────────────────────────────────────────────── */

export function weekdayOf(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** "2026-12-03" to "2026-11". */
export function previousMonth(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** "November", or "December 2026" when the month is not in today's year. */
export function monthLabel(month: string, today: string): string {
  const name = dayText(`${month}-01`).split(' ')[0]
  return month.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`
}

const payDayText = (ymd: string | null, today: string) => (ymd ? dayText(ymd, { todayYmd: today }) : '')
const sentenceEnd = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`)

/* ── One partner's bookings, in full ─────────────────────────────────── */

/** All of a partner's bookings with their status (the page shows the newest 200; the comparison needs every one). */
export function earningsOf(rows: LedgerRows, referrerId: string, nowMs: number): EarningView[] {
  const scoped: LedgerRows = {
    ...rows,
    earnings: rows.earnings.filter((e) => e.referrer_id === referrerId),
    codes: rows.codes.filter((c) => c.referrer_id === referrerId),
    payouts: rows.payouts.filter((p) => p.referrer_id === referrerId),
  }
  return composeEarnings(scoped, nowMs).earnings
}

/* ── What is new ─────────────────────────────────────────────────────── */

/**
 * The news a status change makes, or none. `prev` is what the last news email recorded (undefined: never told).
 * Money paid or on its way is the payout email's to tell, and a booking being checked is MAPL's to sort out.
 */
export function classify(prev: EarningStatus | undefined, cur: EarningStatus): NewsKind | null {
  if (prev === undefined) {
    if (cur === 'cancelled' || cur === 'void') return 'not_counted'
    if (cur === 'paid' || cur === 'sending') return null
    return 'booked'
  }
  if (prev === cur) return null
  if (cur === 'paid' || cur === 'sending' || cur === 'check') return null
  if (cur === 'ready' && (prev === 'upcoming' || prev === 'check')) return 'earned'
  if (cur === 'held' && (prev === 'upcoming' || prev === 'ready' || prev === 'check')) return 'on_hold'
  if ((cur === 'upcoming' || cur === 'ready') && prev === 'held') return 'counts_again'
  if ((cur === 'cancelled' || cur === 'void') && OPEN.includes(prev)) return 'not_counted'
  return null
}

function notCountedSentence(e: EarningView): string {
  if (e.status === 'void') return e.note ? `We did not count this booking: ${sentenceEnd(e.note)}` : 'We did not count this booking.'
  return 'The booking was cancelled or refunded, so it does not earn a commission.'
}

function newsSentence(kind: NewsKind, e: EarningView, today: string): string {
  const c = usd(e.commissionCents)
  const day = payDayText(e.payDay, today)
  switch (kind) {
    case 'booked':
      if (e.status === 'ready') return `The trip has happened, so ${c} is yours, in the payout on ${day}.`
      if (e.status === 'held') return `The guest has asked for a refund, so this one waits. If they keep the trip, you earn ${c}.`
      if (e.status === 'upcoming') return `You earn ${c} once the trip has happened, in the payout on ${day}.`
      return `You earn ${c} once the trip has happened.`
    case 'earned':
      return `The trip has happened, so ${c} is yours, in the payout on ${day}.`
    case 'counts_again':
      return e.status === 'ready'
        ? `The guest kept the trip, so it counts again: ${c} is yours, in the payout on ${day}.`
        : `The guest kept the trip, so it counts again: you earn ${c} once the trip has happened, in the payout on ${day}.`
    case 'on_hold':
      return 'The guest has asked for a refund, so this commission waits. If they keep the trip, it counts again.'
    case 'not_counted':
      return notCountedSentence(e)
  }
}

const KIND_ORDER: NewsKind[] = ['booked', 'earned', 'counts_again', 'on_hold', 'not_counted']

function line(e: EarningView, sentence: string, struck: boolean): DigestLine {
  return { what: e.what, days: e.days, code: e.code, guestPaid: usd(e.guestPaidCents), commission: usd(e.commissionCents), sentence, struck }
}

/** "Coming to you", as the page's next-payout card says it, or null when nothing is waiting. */
export function comingBlock(view: ReferrerView, today: string): ComingBlock | null {
  const total = view.totals.waitingCents
  if (total <= 0) return null
  const next = view.next
  const day = payDayText(next.day, today)
  let sentence: string
  switch (next.block) {
    case 'no_account':
      sentence = 'Add your Wise US-dollar account on your referral page so we can pay you.'
      break
    case 'account_hold':
      sentence = next.holdUntilDay
        ? `Your new Wise account is in its security wait until ${payDayText(next.holdUntilDay, today)}. Payouts start after that.`
        : 'Your new Wise account is in its security wait. Payouts start after that.'
      break
    case 'earlier_payout':
      sentence = 'An earlier payout needs a look before the next one. We will write to you about it.'
      break
    case 'below_minimum':
      sentence = `Payouts start at ${usd(MIN_PAYOUT_USD * 100)}, so this waits for a later payout.`
      break
    case 'paused':
      sentence = 'Your partnership is paused, so payouts wait. Reply to this email with any questions.'
      break
    default:
      if (next.amountCents >= total) sentence = `All of it is in the payout on ${day}.`
      else if (next.amountCents > 0) sentence = `${usd(next.amountCents)} of it is in the payout on ${day}. The rest follows in the first monthly payout after each trip.`
      else sentence = 'Each commission is paid in the first monthly payout after its trip has happened.'
  }
  return { totalCents: total, total: usd(total), sentence, needsAccount: next.block === 'no_account' }
}

/** What the last news email recorded, or for a first email the bookings older than FIRST_NEWS_DAYS as already told. */
export function toldBefore(sent: EventRow[], referrerId: string, earnings: EarningView[], nowMs: number): Record<string, EarningStatus> {
  const last = sent
    .filter((e) => e.referrer_id === referrerId && e.kind === 'news_sent')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  const recorded = last?.detail && typeof last.detail === 'object' ? (last.detail as { statuses?: unknown }).statuses : null
  if (recorded && typeof recorded === 'object') return recorded as Record<string, EarningStatus>
  const since = nowMs - FIRST_NEWS_DAYS * 86_400_000
  const told: Record<string, EarningStatus> = {}
  for (const e of earnings) if (Date.parse(e.bookedAt) < since) told[e.id] = e.status
  return told
}

export function newsFor(referrer: ReferrerRow, earnings: EarningView[], told: Record<string, EarningStatus>, view: ReferrerView, today: string): NewsPlan | null {
  const lines: NewsLine[] = []
  const statuses: Record<string, EarningStatus> = {}
  for (const e of earnings) {
    statuses[e.id] = e.status
    const kind = classify(told[e.id], e.status)
    if (kind) lines.push({ ...line(e, newsSentence(kind, e, today), kind === 'not_counted'), kind })
  }
  if (!lines.length) return null
  // Newest first within each kind (earnings arrive newest first), kinds in a fixed order.
  lines.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))

  const booked = lines.filter((l) => l.kind === 'booked').length
  const earned = earnings.filter((e) => {
    const k = classify(told[e.id], e.status)
    return k === 'earned' || (k === 'counts_again' && e.status === 'ready')
  }).reduce((s, e) => s + e.commissionCents, 0)
  const subject = booked === 1
    ? 'A guest booked with your code'
    : booked > 1
      ? `${booked} guests booked with your codes`
      : earned > 0
        ? `You earned ${usd(earned)}`
        : 'An update on bookings made with your codes'
  const first = lines[0]
  return {
    referrer: { id: referrer.id, name: referrer.name, email: referrer.email },
    lines,
    coming: comingBlock(view, today),
    subject,
    preheader: `${first.what}, ${first.days}. ${first.sentence}`.slice(0, 180),
    statuses,
    key: `referral-news/${referrer.id}/${today}`,
  }
}

/* ── The statement ───────────────────────────────────────────────────── */

function statementSentence(e: EarningView, today: string): string {
  const day = payDayText(e.payDay, today)
  switch (e.status) {
    case 'upcoming': return `In the payout on ${day}, once the trip has happened.`
    case 'ready': return `Earned. In the payout on ${day}.`
    case 'sending': return 'On its way to your Wise account.'
    case 'paid': return e.paidDay ? `Paid on ${payDayText(e.paidDay, today)}.` : 'Paid.'
    case 'held': return 'Waiting: the guest has asked for a refund.'
    case 'check': return 'We are checking the trip dates.'
    case 'cancelled': return 'Cancelled or refunded, so not earned.'
    case 'void': return e.note ? `Not counted: ${sentenceEnd(e.note)}` : 'Not counted.'
  }
}

export function statementFor(rows: LedgerRows, referrer: ReferrerRow, earnings: EarningView[], view: ReferrerView, month: string, today: string): StatementPlan | null {
  const inMonth = earnings.filter((e) => localDay(Date.parse(e.bookedAt)).startsWith(`${month}-`))
  const mine = rows.payouts.filter((p) => p.referrer_id === referrer.id && (p.status === 'funded' || p.status === 'sent'))
  const cents = (v: number | string) => Math.round(Number(v) * 100) || 0
  const paidInMonthCents = mine.filter((p) => p.pay_day.startsWith(`${month}-`)).reduce((s, p) => s + cents(p.amount_usd), 0)
  const sentTodayCents = mine.filter((p) => p.pay_day === today).reduce((s, p) => s + cents(p.amount_usd), 0)
  const coming = comingBlock(view, today)
  if (!inMonth.length && !paidInMonthCents && !sentTodayCents && !coming) return null

  const label = monthLabel(month, today)
  const commissionCents = inMonth.filter((e) => COUNTED.includes(e.status)).reduce((s, e) => s + e.commissionCents, 0)
  const n = inMonth.length
  const parts = [n ? `${n === 1 ? 'One booking' : `${n} bookings`} with your codes in ${label}.` : `No new bookings with your codes in ${label}.`]
  if (coming) parts.push(`Coming to you: ${coming.total}.`)
  return {
    referrer: { id: referrer.id, name: referrer.name, email: referrer.email },
    month,
    monthLabel: label,
    lines: inMonth.map((e) => line(e, statementSentence(e, today), e.status === 'cancelled' || e.status === 'void')),
    bookings: n,
    commissionCents,
    paidInMonthCents,
    sentTodayCents,
    coming,
    subject: `Your ${label} referral statement`,
    preheader: parts.join(' '),
    key: `referral-statement/${referrer.id}/${month}`,
  }
}

/* ── The day's plan ──────────────────────────────────────────────────── */

/**
 * Who gets what today. `sent` is the referral_events rows of kinds news_sent and statement_sent. `force` makes a dry
 * run plan a kind on any day (the route allows it only without sending).
 */
export function planDigests(rows: LedgerRows, sent: EventRow[], nowMs: number, opts: { force?: 'weekly' | 'monthly' } = {}): DigestPlan {
  const today = localDay(nowMs)
  const weekly = opts.force ? opts.force === 'weekly' : weekdayOf(today) === NEWS_WEEKDAY
  const monthly = opts.force ? opts.force === 'monthly' : Number(today.slice(8, 10)) <= STATEMENT_LAST_DAY
  const month = monthly ? previousMonth(today) : null
  const news: NewsPlan[] = []
  const statements: StatementPlan[] = []

  for (const r of rows.referrers) {
    if (r.status !== 'active') continue
    const earnings = earningsOf(rows, r.id, nowMs)
    const view = composeReferrerView(rows, r, nowMs)
    let statementToday = false
    if (month && !sent.some((e) => e.referrer_id === r.id && e.kind === 'statement_sent' && (e.detail as { month?: unknown } | null)?.month === month)) {
      const st = statementFor(rows, r, earnings, view, month, today)
      if (st) {
        statements.push(st)
        statementToday = true
      }
    }
    if (weekly && !statementToday) {
      const n = newsFor(r, earnings, toldBefore(sent, r.id, earnings, nowMs), view, today)
      if (n) news.push(n)
    }
  }
  return { today, weekly, month, news, statements }
}
