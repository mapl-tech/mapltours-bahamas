import { NextRequest, NextResponse } from 'next/server'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { reportMetaLead } from '@/lib/meta-capi'
import { tipsConsentValid, type TipsDefault } from '@/lib/trip-tips'
import { countryFromHeaders } from '@/lib/visitor-country'
import { NO_STORE_HEADERS } from '@/lib/no-store'
import { isTrackedHost } from '@/lib/tracker-gate'
import { WELCOME_CODE } from '@/lib/region'

/**
 * The 5% code popup's submit (components/CouponPopup).
 *
 * The email itself is sent by a lead function of this site's own, once there
 * is one (LEAD_UPSTREAM_URL: none yet, so this answers 503 and the popup stays
 * off, lib/region FEATURES.couponPopup). It owns the template, the Resend
 * audience and the HubSpot contact; this route is the site's front door to
 * it: rate limit, honeypot, validation, then a server-to-server call with
 * `channel: 'site'` so the footer, the HubSpot source and the Resend tags name
 * the site.
 *
 * No event id is forwarded upstream on purpose: that function may report a
 * lead to a pixel of its own. This site's pixel gets it instead, here, with
 * the id the browser used, so Meta counts one lead on the right pixel.
 *
 * The trip-tips box travels as the guest left it (`optIn`) and as it looked
 * before they touched it (`optInDefault`), plus the country Netlify placed
 * them in. The country is read here, from this request: the lead function's
 * own geo would be this server's location, and the browser's word for it is
 * not ours to trust. The lead function decides and records consent
 * (lib/trip-tips has the same rule); `tips` in the reply only says whether the
 * popup may tell the guest tips are on.
 */
export const runtime = 'nodejs'

// No default: a sister site's lead function would put a Bahamas guest on that site's list and send that site's code.
const UPSTREAM = process.env.LEAD_UPSTREAM_URL || ''
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PLACES = new Set(['home', 'explore', 'transfers'])
const FALLBACK_CODE = WELCOME_CODE
const GENERIC = 'We could not send it just now. Try again in a moment.'

interface LeadBody {
  email?: string
  /** Honeypot; a real guest never fills it. */
  website?: string
  place?: string
  page?: string
  eventId?: string
  optIn?: unknown
  optInDefault?: unknown
}

// Plain JSON for every answer, never cached: each one is about one guest.
function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

export async function POST(req: NextRequest) {
  if (!UPSTREAM) return reply({ error: GENERIC }, 503)
  const ip = getIp(req)
  if (rateLimit(ip, { windowMs: 60_000, max: 5, bucket: 'lead' })) {
    return reply({ error: 'Too many tries. Give it a minute and try again.' }, 429)
  }

  let body: LeadBody
  try {
    body = (await req.json()) as LeadBody
  } catch {
    return reply({ error: 'Invalid request' }, 400)
  }

  // Honeypot. Logged, because a browser autofilling the field can make real
  // people look like bots (app/api/contact says more).
  if (body.website && body.website.trim()) {
    console.warn('[lead] honeypot tripped, lead dropped')
    return reply({ ok: true, code: FALLBACK_CODE })
  }

  const email = (body.email ?? '').trim().toLowerCase().slice(0, 200)
  if (!EMAIL_RE.test(email)) {
    return reply({ error: 'That does not look like an email address. Check it and try again.' }, 400)
  }
  const place = PLACES.has(String(body.place)) ? String(body.place) : 'home'
  const page = typeof body.page === 'string' && /^https?:\/\//.test(body.page) ? body.page.slice(0, 300) : ''
  const eventId = typeof body.eventId === 'string' && /^[\w-]{8,64}$/.test(body.eventId) ? body.eventId : null
  // Only a literal true is a ticked box. A default we cannot read is taken
  // as 'checked', the value that proves nothing, so a garbled request can
  // never pass for a box the guest ticked themselves.
  const optIn = body.optIn === true
  const optInDefault: TipsDefault = body.optInDefault === 'unchecked' ? 'unchecked' : 'checked'
  const country = countryFromHeaders(req.headers)
  // Netlify should place every real visitor. If this starts firing on the
  // live site, the geo header is not reaching the function, and the lead
  // function records sign-ups with no country. Which header arrived tells a
  // missing header from an unreadable one; no visitor data is logged.
  if (!country) {
    console.warn('[lead] no geo header', { nfGeo: req.headers.has('x-nf-geo'), xCountry: req.headers.has('x-country') })
  }

  let upstream: Response
  try {
    upstream = await fetch(UPSTREAM, {
      method: 'POST',
      // The shared secret proves to the lead function that this relay is the
      // site, so it may trust the country below (it cannot see the visitor's
      // own location on a relayed call). Without it the sign-up is recorded
      // with no country, and a pre-ticked box never counts as consent.
      headers: { 'content-type': 'application/json', ...(process.env.LEAD_RELAY_SECRET ? { 'x-mapl-relay': process.env.LEAD_RELAY_SECRET } : {}) },
      body: JSON.stringify({ email, source: `popup-${place}`, page, channel: 'site', optIn, optInDefault, country }),
      signal: AbortSignal.timeout(9000),
    })
  } catch (e) {
    console.warn('[lead] upstream unreachable', { error: e instanceof Error ? e.message : String(e) })
    return reply({ error: GENERIC }, 502)
  }
  const j = (await upstream.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string; tips?: unknown }
  if (!upstream.ok || !j.ok) {
    // 400 and 502 from the lead function carry a sentence written for the guest
    // (a bad address, an address the provider refuses); anything else is
    // ours to explain generically.
    const message = (upstream.status === 400 || upstream.status === 502) && typeof j.error === 'string' ? j.error : GENERIC
    console.warn('[lead] upstream refused', { status: upstream.status })
    return reply({ error: message }, upstream.status === 400 ? 400 : 502)
  }

  // Only the live site feeds the live pixel (lib/tracker-gate): a popup on a
  // dev server or a deploy preview still gets its code, but Meta hears nothing.
  let pageHost = ''
  try { pageHost = page ? new URL(page).hostname : '' } catch { pageHost = '' }
  if (eventId && isTrackedHost(pageHost)) {
    await reportMetaLead({
      email,
      eventId,
      ip,
      userAgent: req.headers.get('user-agent'),
      cookie: req.headers.get('cookie'),
      sourceUrl: page,
      contentName: `popup-${place}`,
    })
  }

  // Tips are "on" only when the lead function says it recorded them
  // (`tips: true`). A reply without the field ignored the box, so it is a no:
  // the popup never claims consent nobody wrote down. The local rule stays as
  // a second check on what it accepted.
  const tips = tipsConsentValid({ optIn, defaultShown: optInDefault, country }) && j.tips === true
  return reply({ ok: true, code: typeof j.code === 'string' && j.code ? j.code : FALLBACK_CODE, tips })
}
