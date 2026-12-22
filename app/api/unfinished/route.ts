import { NextResponse, type NextRequest } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import Stripe from 'stripe'
import { createServiceClient } from '@/lib/supabase/service'
import { finishWhatWasBegun } from '@/lib/unfinished'

/**
 * The job that finishes what a request began and never finished: a refund whose money has not gone, a booking, a gift
 * card or a cancellation somebody has not been told about (lib/unfinished says how each comes to be). Called every
 * fifteen minutes by netlify/functions/unfinished-cron.mjs; a run with nothing owed finds nothing. `?dry=1` says what
 * is owed and does nothing.
 *
 * Auth: CRON_SECRET in `Authorization: Bearer` only, compared in constant time.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Its own short patience: a Stripe that does not answer is reported, never waited for until the function is ended.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { timeout: 3_000, maxNetworkRetries: 0 })

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const got = Buffer.from((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''))
  const want = Buffer.from(secret)
  return got.length === want.length && timingSafeEqual(got, want)
}

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'CRON_SECRET not set' }, { status: 500 })
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  try {
    const result = await finishWhatWasBegun(createServiceClient(), stripe, Date.now(), req.nextUrl.searchParams.get('dry') === '1')
    if (result.found || result.unread.length) console.log('[unfinished]', JSON.stringify(result))
    const ok = result.unread.length === 0
    return NextResponse.json({ ok, ...result }, { status: ok ? 200 : 500, headers: { 'cache-control': 'no-store' } })
  } catch (e) {
    console.error('[unfinished] failed', e instanceof Error ? e.message : String(e))
    return NextResponse.json({ ok: false, error: 'run failed' }, { status: 500 })
  }
}
