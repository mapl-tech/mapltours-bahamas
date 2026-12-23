import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { buildLeadEvent } from '../../lib/meta-capi'

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => false, getIp: () => '203.0.113.9' }))
// The server reports a lead only to this site's own pixel (lib/meta-capi): a stand-in id keeps the sending tested
// without the live one. Never a sister site's (tests/unit/region.spec.ts).
vi.mock('../../lib/region', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/region')>()),
  ANALYTICS: { ga4: null, googleAds: null, metaPixel: '1000000000000055', hotjar: null },
}))
// The sign-up itself (lib/welcome-lead-server) has its own tests; here it answers as each case needs.
type Delivery = { ok: true; code: string; mail: 'sent' | 'held' | 'test' } | { ok: false; status: 502 | 503 }
const deliver = vi.hoisted(() => ({ next: null as unknown, calls: [] as Array<Record<string, unknown>> }))
vi.mock('@/lib/welcome-lead-server', () => ({
  deliverWelcomeCode: async (input: Record<string, unknown>) => {
    deliver.calls.push(input)
    return deliver.next
  },
}))

import { POST } from '@/app/api/lead/route'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
// Netlify's geo header: base64 of a UTF-8 JSON object.
const nfGeo = (code: string) => Buffer.from(JSON.stringify({ city: 'X', country: { code } }), 'utf8').toString('base64')
const SENT: Delivery = { ok: true, code: 'BAHAMAS5', mail: 'sent' }

function req(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('https://mapltoursbahamas.com/api/lead', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (iPhone)', cookie: '_fbp=fb.1.1700000000000.123456; other=x', ...headers },
    body: JSON.stringify(body),
  })
}

describe('POST /api/lead (the 5% code popup)', () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []

  beforeEach(() => {
    calls.length = 0
    deliver.calls.length = 0
    deliver.next = SENT
    process.env.META_PIXEL_ID = '1000000000000055'
    process.env.META_CAPI_TOKEN = 'test-token'
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} })
      return new Response('{"events_received":1}', { status: 200 })
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.META_PIXEL_ID
    delete process.env.META_CAPI_TOKEN
  })

  const meta = () => calls.filter((c) => c.url.includes('graph.facebook.com'))

  test('a good address goes to the sign-up with its place, page and country, then to this site\'s pixel with the browser event id', async () => {
    const r = await POST(req({ email: 'Guest@Mailbox.org ', place: 'explore', page: 'https://mapltoursbahamas.com/explore?utm_source=ig', eventId: 'evt-12345678' }, { 'x-nf-geo': nfGeo('US') }))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, code: 'BAHAMAS5', tips: false })
    expect(deliver.calls).toHaveLength(1)
    expect(deliver.calls[0]).toMatchObject({ email: 'guest@mailbox.org', place: 'explore', page: 'https://mapltoursbahamas.com/explore?utm_source=ig', country: 'US' })
    expect(typeof deliver.calls[0].nowMs).toBe('number')
    // The event id stays here, for this site's pixel; the sign-up is never handed it.
    expect('eventId' in deliver.calls[0]).toBe(false)

    const m = meta()
    expect(m).toHaveLength(1)
    expect(m[0].url).toContain('/1000000000000055/events')
    const ev = (m[0].body.data as Array<Record<string, unknown>>)[0]
    expect(ev.event_name).toBe('Lead')
    expect(ev.event_id).toBe('evt-12345678')
    expect(ev.event_source_url).toBe('https://mapltoursbahamas.com/explore?utm_source=ig')
    const ud = ev.user_data as Record<string, unknown>
    expect(ud.em).toEqual([sha('guest@mailbox.org')])
    expect(ud.client_ip_address).toBe('203.0.113.9')
    expect(ud.fbp).toBe('fb.1.1700000000000.123456')
    expect((ev.custom_data as Record<string, unknown>).content_name).toBe('popup-explore')
  })

  test('a repeat the same day still gets its code, but sent no email, so Meta hears of no new lead', async () => {
    deliver.next = { ok: true, code: 'BAHAMAS5', mail: 'held' }
    const r = await POST(req({ email: 'guest@mailbox.org', place: 'home', page: 'https://mapltoursbahamas.com/', eventId: 'evt-12345678' }))
    expect(await r.json()).toEqual({ ok: true, code: 'BAHAMAS5', tips: false })
    expect(meta()).toHaveLength(0)
  })

  test('a made-up address gets its code, and Meta never hears of it', async () => {
    deliver.next = { ok: true, code: 'BAHAMAS5', mail: 'test' }
    await POST(req({ email: 'alex.morgan@example.com', place: 'home', page: 'https://mapltoursbahamas.com/', eventId: 'evt-12345678' }))
    // A Resend test inbox is mailed (the sign-up says "sent"), and is still nobody's lead.
    deliver.next = SENT
    await POST(req({ email: 'delivered@resend.dev', place: 'home', page: 'https://mapltoursbahamas.com/', eventId: 'evt-12345678' }))
    expect(deliver.calls).toHaveLength(2)
    expect(meta()).toHaveLength(0)
  })

  test('a popup on a dev server or a deploy preview still sends the code, but the live pixel hears nothing', async () => {
    for (const page of ['http://localhost:3100/', 'https://deploy-preview-3--mapltours-bahamas.netlify.app/explore']) {
      const r = await POST(req({ email: 'guest@mailbox.org', place: 'home', page, eventId: 'evt-12345678' }))
      expect(r.status).toBe(200)
    }
    expect(deliver.calls).toHaveLength(2)
    expect(meta()).toHaveLength(0)
  })

  test('no event id from the browser (tracking declined): the email still goes, Meta hears nothing', async () => {
    const r = await POST(req({ email: 'guest@mailbox.org', place: 'home', page: 'https://mapltoursbahamas.com/' }))
    expect(r.status).toBe(200)
    expect(deliver.calls).toHaveLength(1)
    expect(meta()).toHaveLength(0)
  })

  test('the honeypot says yes and calls nobody', async () => {
    const r = await POST(req({ email: 'bot@mailbox.org', website: 'http://spam', place: 'home' }))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, code: 'BAHAMAS5', tips: false })
    expect(deliver.calls).toHaveLength(0)
    expect(calls).toHaveLength(0)
  })

  test('a bad address is refused before anything is sent', async () => {
    const r = await POST(req({ email: 'not-an-email', place: 'home' }))
    expect(r.status).toBe(400)
    expect(((await r.json()) as { error: string }).error).toMatch(/email address/)
    expect(deliver.calls).toHaveLength(0)
  })

  test('a code the sign-up will not hand out (503) or an email that did not go (502) is one plain sentence, and Meta hears nothing', async () => {
    for (const status of [503, 502] as const) {
      deliver.next = { ok: false, status }
      const r = await POST(req({ email: 'guest@mailbox.org', place: 'home', page: 'https://mapltoursbahamas.com/', eventId: 'evt-12345678' }))
      expect(r.status).toBe(status)
      expect(await r.json()).toEqual({ error: 'We could not send it just now. Try again in a moment.' })
    }
    expect(meta()).toHaveLength(0)
  })

  test('the transfers page is a known place; an unknown place is home; a stray page URL is dropped', async () => {
    await POST(req({ email: 'guest@mailbox.org', place: 'transfers', page: 'https://mapltoursbahamas.com/transfers' }))
    await POST(req({ email: 'guest@mailbox.org', place: '../admin', page: 'javascript:alert(1)' }))
    expect(deliver.calls.map((c) => [c.place, c.page])).toEqual([['transfers', 'https://mapltoursbahamas.com/transfers'], ['home', '']])
  })

  test('the country comes from the request headers, never the body; x-country is the fallback, upper-cased', async () => {
    await POST(req({ email: 'guest@mailbox.org', place: 'home', country: 'US' }, { 'x-nf-geo': nfGeo('CA') }))
    await POST(req({ email: 'guest@mailbox.org', place: 'home', country: 'US' }))
    await POST(req({ email: 'guest@mailbox.org', place: 'home' }, { 'x-country': 'gb' }))
    await POST(req({ email: 'guest@mailbox.org', place: 'home' }, { 'x-nf-geo': 'not-json!!', 'x-country': 'USA' }))
    expect(deliver.calls.map((c) => c.country)).toEqual(['CA', null, 'GB', null])
  })

  test('the trip-tips box is not offered, so the answer never says tips are on, whatever the request claims', async () => {
    for (const optIn of [true, 'yes', 1]) {
      const r = await POST(req({ email: 'guest@mailbox.org', place: 'home', optIn, optInDefault: 'unchecked' }, { 'x-nf-geo': nfGeo('US') }))
      expect(((await r.json()) as { tips: unknown }).tips).toBe(false)
    }
  })

  test('a lead with no readable geo header logs one line saying which header arrived, and nothing about the visitor', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await POST(req({ email: 'guest@mailbox.org', place: 'home' }, { 'x-nf-geo': nfGeo('US') }))
      expect(warn.mock.calls.some(([m]) => m === '[lead] no geo header')).toBe(false)
      await POST(req({ email: 'guest@mailbox.org', place: 'home' }, { 'x-nf-geo': 'garbage!!' }))
      const call = warn.mock.calls.find(([m]) => m === '[lead] no geo header')!
      expect(call[1]).toEqual({ nfGeo: true, xCountry: false })
      expect(JSON.stringify(warn.mock.calls)).not.toContain('guest@mailbox.org')
    } finally {
      warn.mockRestore()
    }
  })

  test('every answer is no-store, for the browser and for the Netlify CDN', async () => {
    const check = (r: Response) => {
      expect(r.headers.get('cache-control')).toBe('no-store')
      expect(r.headers.get('netlify-cdn-cache-control')).toBe('no-store')
    }
    check(await POST(req({ email: 'guest@mailbox.org', place: 'home' })))
    check(await POST(req({ email: 'nope' })))
    check(await POST(req({ email: 'guest@mailbox.org', website: 'http://spam' })))
    deliver.next = { ok: false, status: 503 }
    check(await POST(req({ email: 'guest@mailbox.org', place: 'home' })))
  })
})

describe('buildLeadEvent', () => {
  beforeEach(() => { process.env.META_PIXEL_ID = '1000000000000055'; process.env.META_CAPI_TOKEN = 'test-token' })
  afterEach(() => { delete process.env.META_PIXEL_ID; delete process.env.META_CAPI_TOKEN })

  test('skips without the env, an event id, or a usable email', () => {
    delete process.env.META_CAPI_TOKEN
    expect(buildLeadEvent({ email: 'a@b.co', eventId: 'evt-12345678' })).toHaveProperty('skipped')
    process.env.META_CAPI_TOKEN = 'test-token'
    expect(buildLeadEvent({ email: 'a@b.co', eventId: 'short' })).toHaveProperty('skipped')
    expect(buildLeadEvent({ email: 'nope', eventId: 'evt-12345678' })).toHaveProperty('skipped')
  })

  test('an off-site source url falls back to the home page', () => {
    const p = buildLeadEvent({ email: 'a@b.co', eventId: 'evt-12345678', sourceUrl: 'https://evil.example/x' }, 1_700_000_000_000)
    expect('body' in p && (p.body.data as Array<Record<string, unknown>>)[0].event_source_url).toBe('https://mapltoursbahamas.com/')
    expect('body' in p && (p.body.data as Array<Record<string, unknown>>)[0].event_time).toBe(1_700_000_000)
  })
})
