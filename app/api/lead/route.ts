import { NextRequest, NextResponse } from 'next/server'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { reportMetaLead } from '@/lib/meta-capi'
import { countryFromHeaders } from '@/lib/visitor-country'
import { NO_STORE_HEADERS } from '@/lib/no-store'
import { isTrackedHost } from '@/lib/tracker-gate'
import { isTestAddress } from '@/lib/test-address'
import { deliverWelcomeCode } from '@/lib/welcome-lead-server'
import { WELCOME_CODE } from '@/lib/region'

/**
 * The 5% code popup's submit (components/CouponPopup).
 *
 * The front door: rate limit, honeypot, validation. Then this site's own sign-up (lib/welcome-lead-server) checks the
 * coupon is still what the popup says, emails the code at most once a day per address, and saves the guest as a lead in
 * this site's HubSpot. Never a sister site's lead function: the MAPL Tours Jamaica one sends JAMAICA5 and keeps its own
 * list. Until Dec 23 2026 this route relayed to a lead function of the site's own that was never built, so the popup
 * stayed off.
 *
 * This site's pixel hears of the lead here, with the event id the browser used, so Meta counts one lead: only for an
 * email that went just now (a repeat the same day is not a new lead), only from the live site (lib/tracker-gate), and
 * never for a made-up address (lib/test-address).
 *
 * The trip-tips box is not offered (lib/trip-tips TIPS_SIGNUP_OPEN), so the answer's `tips` is always false and the
 * popup never says tips are on.
 */
export const runtime = 'nodejs'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PLACES = new Set(['home', 'explore', 'transfers'])
const GENERIC = 'We could not send it just now. Try again in a moment.'

interface LeadBody {
  email?: string
  /** Honeypot; a real guest never fills it. */
  website?: string
  place?: string
  page?: string
  eventId?: string
}

// Plain JSON for every answer, never cached: each one is about one guest.
function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS })
}

export async function POST(req: NextRequest) {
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
    return reply({ ok: true, code: WELCOME_CODE, tips: false })
  }

  const email = (body.email ?? '').trim().toLowerCase().slice(0, 200)
  if (!EMAIL_RE.test(email)) {
    return reply({ error: 'That does not look like an email address. Check it and try again.' }, 400)
  }
  const place = PLACES.has(String(body.place)) ? String(body.place) : 'home'
  const page = typeof body.page === 'string' && /^https?:\/\//.test(body.page) ? body.page.slice(0, 300) : ''
  const eventId = typeof body.eventId === 'string' && /^[\w-]{8,64}$/.test(body.eventId) ? body.eventId : null
  const country = countryFromHeaders(req.headers)
  // Netlify should place every real visitor. If this starts firing on the
  // live site, the geo header is not reaching the function, and leads are
  // saved with no country. Which header arrived tells a missing header from an
  // unreadable one; no visitor data is logged.
  if (!country) {
    console.warn('[lead] no geo header', { nfGeo: req.headers.has('x-nf-geo'), xCountry: req.headers.has('x-country') })
  }

  const d = await deliverWelcomeCode({ email, place, page, country, nowMs: Date.now() })
  if (!d.ok) return reply({ error: GENERIC }, d.status)

  // Only the live site feeds the live pixel (lib/tracker-gate): a popup on a
  // dev server or a deploy preview still gets its code, but Meta hears nothing.
  let pageHost = ''
  try { pageHost = page ? new URL(page).hostname : '' } catch { pageHost = '' }
  if (d.mail === 'sent' && eventId && isTrackedHost(pageHost) && !isTestAddress(email)) {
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

  return reply({ ok: true, code: d.code, tips: false })
}
