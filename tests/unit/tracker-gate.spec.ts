import { describe, test, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { isTrackedHost, trackersAllowedOn, withoutSecretParams } from '../../lib/tracker-gate'
import { middleware } from '../../middleware'
import { SITE_HOST, SITE_ORIGIN } from '../../lib/region'

// The /checkout session refresh needs Supabase; these tests are about redirects only, so the
// page a redirect chain ends on answers "go on" without one.
vi.mock('@/lib/supabase/middleware', async () => {
  const { NextResponse } = await import('next/server')
  return { updateSession: async () => NextResponse.next() }
})

describe('only the live site feeds the live pixel and GA', () => {
  test.each([SITE_HOST, `www.${SITE_HOST}`, SITE_HOST.toUpperCase()])('%s is tracked', (h) => {
    expect(isTrackedHost(h)).toBe(true)
  })
  test.each([
    'localhost', '127.0.0.1', `bio.${SITE_HOST}`,
    '6ac51fe429617e00085ea824--mapltours-bahamas.netlify.app', 'mapltours-bahamas.netlify.app',
    `${SITE_HOST}.evil.example`, '',
    // The sister sites count their own visitors.
    'mapltours.com', 'www.mapltours.com', 'mapltoursdr.com', 'www.mapltoursdr.com',
  ])('%s is not', (h) => {
    expect(isTrackedHost(h)).toBe(false)
  })
})

describe('pages that never carry a tag', () => {
  // Where a referrer types bank details, and the staff's pages (the office desk and the driver portal), which show every
  // guest's name, phone, hotel and flight: Hotjar would record them and the Meta pixel's automatic matching read them.
  test.each([
    '/referrals', '/referrals/login', '/admin', '/admin/', '/admin/bookings', '/admin/dispatch/MAPL-0001', '/admin/referrals',
    '/driver', '/driver/login',
  ])('%s carries none', (p) => {
    expect(trackersAllowedOn(p)).toBe(false)
  })
  test.each([
    '/', '/transfers', '/transfers/checkout', '/checkout', '/experience/nassau-sightseeing-tour', '/profile', '/login',
    // Only whole names: a page whose name merely starts the same way is a guest's page like any other.
    '/administration-fees', '/drivers-wanted', '/blog/admin',
    null, undefined, '',
  ])('%s may carry them', (p) => {
    expect(trackersAllowedOn(p)).toBe(true)
  })
})

describe("Stripe's client secret never reaches a tag", () => {
  test('withoutSecretParams drops the secrets and keeps what the confirm page reads', () => {
    const u = withoutSecretParams(`${SITE_ORIGIN}/transfers/confirm?payment_intent=pi_1&payment_intent_client_secret=pi_1_secret_x&redirect_status=succeeded`)
    expect(u?.pathname + (u?.search ?? '')).toBe('/transfers/confirm?payment_intent=pi_1&redirect_status=succeeded')
    const s = withoutSecretParams(`${SITE_ORIGIN}/checkout/confirm?setup_intent=seti_1&setup_intent_client_secret=s`)
    expect(s?.search).toBe('?setup_intent=seti_1')
  })

  test('nothing to remove, or junk, is null and never throws', () => {
    expect(withoutSecretParams(`${SITE_ORIGIN}/checkout/confirm?payment_intent=pi_1&redirect_status=succeeded`)).toBeNull()
    expect(withoutSecretParams('not a url')).toBeNull()
    expect(withoutSecretParams(undefined as unknown as string)).toBeNull()
  })

  test.each([
    ['/transfers/confirm?payment_intent=pi_1&payment_intent_client_secret=pi_1_secret_x&redirect_status=succeeded', '/transfers/confirm?payment_intent=pi_1&redirect_status=succeeded'],
    // /checkout is an auth route: the redirect comes before the session refresh.
    ['/checkout/confirm?payment_intent=pi_2&payment_intent_client_secret=pi_2_secret_y&redirect_status=succeeded', '/checkout/confirm?payment_intent=pi_2&redirect_status=succeeded'],
    ['/gifts?payment_intent=pi_3&payment_intent_client_secret=pi_3_secret_z&redirect_status=succeeded', '/gifts?payment_intent=pi_3&redirect_status=succeeded'],
  ])('the middleware sends %s to the same page without the secret', async (from, to) => {
    const res = await middleware(new NextRequest(`${SITE_ORIGIN}${from}`))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(`${SITE_ORIGIN}${to}`)
  })

  // Follow the middleware's redirects the way a browser would, at most `limit` hops.
  async function follow(href: string, limit = 5) {
    const hops: Array<{ status: number; to: string }> = []
    let url = href
    for (let i = 0; i < limit; i++) {
      const res = await middleware(new NextRequest(url))
      const loc = res.headers.get('location')
      if (!loc) break
      url = new URL(loc, url).href
      hops.push({ status: res.status, to: url })
    }
    return { hops, end: url }
  }

  test('with a capital in the path too, the secret goes first and the case fix second: two hops, then the page', async () => {
    const { hops, end } = await follow(`${SITE_ORIGIN}/Checkout/confirm?payment_intent=pi_2&payment_intent_client_secret=s&redirect_status=succeeded`)
    expect(hops.map((h) => h.status)).toEqual([307, 308])
    expect(hops[0].to).toBe(`${SITE_ORIGIN}/Checkout/confirm?payment_intent=pi_2&redirect_status=succeeded`)
    expect(end).toBe(`${SITE_ORIGIN}/checkout/confirm?payment_intent=pi_2&redirect_status=succeeded`)
  })

  test.each([
    '/transfers/confirm?payment_intent=pi_1&payment_intent_client_secret=a&payment_intent_client_secret=b&redirect_status=succeeded',
    '/transfers/confirm?payment_intent=pi_1&payment%5Fintent%5Fclient%5Fsecret=a&redirect_status=failed',
    '/checkout/confirm?payment_intent=pi_1&payment_intent_client_secret&redirect_status=succeeded',
    '/checkout/confirm?setup_intent=seti_1&setup_intent_client_secret=x&redirect_status=succeeded',
    '/Gifts?payment_intent_client_secret=only',
  ])('%s ends within two hops with no secret left and nothing else lost', async (from) => {
    const { hops, end } = await follow(`${SITE_ORIGIN}${from}`)
    expect(hops.length).toBeGreaterThan(0)
    expect(hops.length).toBeLessThanOrEqual(2)
    const after = new URL(end)
    expect(after.searchParams.has('payment_intent_client_secret')).toBe(false)
    expect(after.searchParams.has('setup_intent_client_secret')).toBe(false)
    const before = new URL(`${SITE_ORIGIN}${from}`).searchParams
    before.forEach((v, k) => {
      if (k !== 'payment_intent_client_secret' && k !== 'setup_intent_client_secret') expect(after.searchParams.getAll(k)).toContain(v)
    })
  })

  test('a return without a secret passes straight through', async () => {
    const res = await middleware(new NextRequest(`${SITE_ORIGIN}/transfers/confirm?payment_intent=pi_1&redirect_status=succeeded`))
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('x-middleware-next')).toBe('1')
  })
})

describe('Trackers asks the gate', () => {
  test('the host check runs before any tag is allowed', () => {
    const src = readFileSync('components/Trackers.tsx', 'utf8')
    // With the cookie question the component also works out consent, on any host, so the
    // question can be seen on a dev server. The tags are still behind the host: `allowed` needs `tracked`,
    // `tracked` is set from the gate and nothing else, and every tag is inside the `allowed` block.
    expect(src).toContain('setTracked(isTrackedHost(window.location.hostname))')
    expect((src.match(/setTracked\(/g) ?? []).length).toBe(1)
    expect(src).toContain("const allowed = tracked && decision === 'allow'")
    const guard = src.indexOf('{allowed && <>')
    expect(guard).toBeGreaterThan(-1)
    expect(src.indexOf('googletagmanager.com/gtag/js')).toBeGreaterThan(guard)
    expect(src.indexOf('connect.facebook.net')).toBeGreaterThan(guard)
    expect(src.indexOf('static.hotjar.com')).toBeGreaterThan(guard)
  })
})
