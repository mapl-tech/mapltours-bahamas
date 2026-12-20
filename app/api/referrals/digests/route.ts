import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/service'
import { NO_STORE_HEADERS } from '@/lib/no-store'
import { runReferralDigests } from '@/lib/referrals/digest-run'
import { sendNews, sendStatement } from '@/lib/referrals/emails'

/**
 * The referral partners' weekly news and monthly statement: the daily job
 * (netlify/functions/referral-digests-cron.mjs, 11:00 in Nassau: 15:00 UTC in
 * summer and 16:00 in winter, so it is scheduled at both and runs at the one
 * that is 11:00 there), after the payouts. lib/referrals/digest has the rules:
 * news on Mondays only when there is some, a statement on the 1st (caught up
 * to the 7th) only when there is something to report.
 *
 * THE SEND GATE: nothing is sent unless REFERRAL_DIGESTS_ENABLED is exactly
 * '1'. Otherwise every run is dry: it reads and plans and never emails or
 * writes. `?dry=1` makes any run dry and answers the plan (partner ids
 * shortened, what each email would say in counts and subjects, never an
 * address); with `?dry=1&kind=weekly|monthly` a dry run plans that kind on
 * any day.
 *
 * Auth: CRON_SECRET in `Authorization: Bearer`, compared in constant time.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function authorized(request: NextRequest, secret: string): boolean {
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')
  if (!m) return false
  const got = Buffer.from(m[1])
  const want = Buffer.from(secret)
  return got.length === want.length && timingSafeEqual(got, want)
}

const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: NO_STORE_HEADERS })

async function handle(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return fail(500, 'CRON_SECRET not set')
  if (!authorized(request, secret)) return fail(401, 'unauthorized')

  const enabled = process.env.REFERRAL_DIGESTS_ENABLED === '1'
  const askedDry = request.nextUrl.searchParams.get('dry') === '1'
  const send = enabled && !askedDry
  const kind = request.nextUrl.searchParams.get('kind')
  const force = !send && (kind === 'weekly' || kind === 'monthly') ? kind : undefined
  try {
    const { report, plan } = await runReferralDigests({ svc: createServiceClient(), nowMs: Date.now(), send, force, sendNews, sendStatement })
    console.log('[referral-digests]', JSON.stringify(report))
    const compact = askedDry
      ? {
          news: plan.news.map((n) => ({ partner: n.referrer.id.slice(0, 8), subject: n.subject, lines: n.lines.map((l) => l.kind) })),
          statements: plan.statements.map((st) => ({ partner: st.referrer.id.slice(0, 8), subject: st.subject, bookings: st.bookings })),
        }
      : undefined
    return NextResponse.json({ ...report, enabled, ...(compact ? { plan: compact } : {}) }, { headers: NO_STORE_HEADERS })
  } catch (err) {
    console.error('[referral-digests] run stopped', err instanceof Error ? err.message : 'unknown')
    return fail(500, 'referral digests run failed')
  }
}

export async function GET(request: NextRequest) {
  return handle(request)
}

export async function POST(request: NextRequest) {
  return handle(request)
}
