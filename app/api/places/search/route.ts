import { NextResponse } from 'next/server'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { sameSiteRequest } from '@/lib/same-site'
import { SESSION_TOKEN, suggestPlaces } from '@/lib/places-lookup'

/**
 * Places in The Bahamas for what a guest typed into "Find where you're staying"
 * on /transfers (lib/places-lookup). Read-only: it books, prices and stores
 * nothing. Every call is a billed Google request, so it answers only this
 * site's own pages (JSON with our Origin) and only so often per visitor.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const json = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })

export async function POST(request: Request) {
  if (!sameSiteRequest(request)) return json(403, { error: 'forbidden' })
  if (rateLimit(getIp(request), { windowMs: 60_000, max: 60, bucket: 'places-search' })) return json(429, { error: 'rate_limited' })
  const body = (await request.json().catch(() => null)) as { q?: unknown; session?: unknown } | null
  const q = typeof body?.q === 'string' ? body.q.replace(/\s+/g, ' ').trim() : ''
  const session = typeof body?.session === 'string' ? body.session : ''
  if (q.length < 2 || q.length > 120 || !SESSION_TOKEN.test(session)) return json(400, { error: 'invalid' })
  const r = await suggestPlaces(q, session)
  if ('error' in r) return json(r.error === 'unconfigured' ? 503 : 502, { error: 'unavailable' })
  return json(200, { suggestions: r.suggestions })
}
