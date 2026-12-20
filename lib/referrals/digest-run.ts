import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { EVENT_COLS, readLedger } from './server'
import type { EventRow } from './ledger'
import { planDigests, type DigestPlan, type NewsPlan, type StatementPlan } from './digest'

/**
 * The daily run behind the weekly news and the monthly statement
 * (lib/referrals/digest has the rules). It reads the ledger and the sends on
 * record, plans, and, when sending, emails each partner and records the send
 * in referral_events: kind statement_sent with the month, kind news_sent with
 * every booking's status as the email told it, which is what the next news
 * email is compared with. A send whose record cannot be written is counted
 * (`unrecorded`) and logged; the Resend key still stops a repeat that day.
 */

type DB = SupabaseClient

export interface DigestRunDeps {
  svc: DB
  nowMs: number
  send: boolean
  force?: 'weekly' | 'monthly'
  sendNews?: (p: NewsPlan) => Promise<boolean>
  sendStatement?: (p: StatementPlan) => Promise<boolean>
}

export interface DigestReport {
  mode: 'live' | 'dry'
  today: string
  weekly: boolean
  month: string | null
  news: { planned: number; sent: number; failed: number; unrecorded: number }
  statements: { planned: number; sent: number; failed: number; unrecorded: number }
}

/** The sends on record, newest first. */
export async function readDigestSends(svc: DB): Promise<EventRow[]> {
  const { data, error } = await svc
    .from('referral_events')
    .select(EVENT_COLS)
    .in('kind', ['news_sent', 'statement_sent'])
    .order('created_at', { ascending: false })
    .limit(5000)
  if (error) throw new Error('referral_events_unreadable')
  return (data ?? []) as unknown as EventRow[]
}

async function record(svc: DB, referrerId: string, kind: 'news_sent' | 'statement_sent', detail: Record<string, unknown>): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await svc.from('referral_events').insert({ referrer_id: referrerId, kind, detail, actor: 'referral-digests' })
    if (!error) return true
  }
  console.error('[referral-digests] send not recorded', kind, referrerId.slice(0, 8))
  return false
}

export async function runReferralDigests(d: DigestRunDeps): Promise<{ report: DigestReport; plan: DigestPlan }> {
  const [rows, sent] = await Promise.all([readLedger(d.svc), readDigestSends(d.svc)])
  const plan = planDigests(rows, sent, d.nowMs, { force: d.force })
  const report: DigestReport = {
    mode: d.send ? 'live' : 'dry',
    today: plan.today,
    weekly: plan.weekly,
    month: plan.month,
    news: { planned: plan.news.length, sent: 0, failed: 0, unrecorded: 0 },
    statements: { planned: plan.statements.length, sent: 0, failed: 0, unrecorded: 0 },
  }
  if (!d.send) return { report, plan }
  if (!d.sendNews || !d.sendStatement) throw new Error('senders_missing')

  for (const p of plan.statements) {
    const ok = await d.sendStatement(p).catch(() => false)
    if (!ok) { report.statements.failed++; continue }
    report.statements.sent++
    if (!(await record(d.svc, p.referrer.id, 'statement_sent', { month: p.month, bookings: p.bookings }))) report.statements.unrecorded++
  }
  for (const p of plan.news) {
    const ok = await d.sendNews(p).catch(() => false)
    if (!ok) { report.news.failed++; continue }
    report.news.sent++
    if (!(await record(d.svc, p.referrer.id, 'news_sent', { statuses: p.statuses, lines: p.lines.length }))) report.news.unrecorded++
  }
  return { report, plan }
}
