import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import type { CouponRow } from '@/lib/coupons'

/**
 * The welcome popup's sign-up (lib/welcome-lead-server): the code by email from this site at most once a day per
 * address, the guest as a lead in this site's HubSpot, and nothing handed out when the coupon is no longer what the
 * popup says. The database, Resend and HubSpot are stand-ins that answer as each case needs.
 */

const state = vi.hoisted(() => ({
  coupon: null as unknown,
  couponError: null as { message: string } | null,
  sent: new Set<string>(),
  sentError: null as { message: string } | null,
  emails: [] as Array<Record<string, unknown>>,
  emailOk: true,
  hub: [] as Array<{ method: string; url: string; body: Record<string, unknown> | null }>,
  hubAnswer: null as unknown as (method: string, url: string, body: Record<string, unknown> | null) => { status: number; body: unknown },
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      let name = ''
      const chain: Record<string, unknown> = {}
      Object.assign(chain, {
        select: () => chain,
        eq: (_col: string, v: string) => { name = v; return chain },
        maybeSingle: async () => {
          if (table === 'coupons') return { data: state.couponError ? null : state.coupon, error: state.couponError }
          if (table === 'sent_emails') return { data: state.sentError ? null : state.sent.has(name) ? { name } : null, error: state.sentError }
          throw new Error(`unexpected table ${table}`)
        },
      })
      return chain
    },
  }),
}))
vi.mock('@/lib/email/send', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email/send')>()),
  sendEmail: async (input: Record<string, unknown>) => {
    state.emails.push(input)
    if (!state.emailOk) return { ok: false, error: 'down' }
    if (typeof input.dedupe === 'string') state.sent.add(input.dedupe)
    return { ok: true, id: `em_${state.emails.length}` }
  },
}))
vi.mock('@/lib/email/booking', () => ({ resolveOpsRecipients: () => ['contact@mapltoursbahamas.com'] }))

import { deliverWelcomeCode } from '@/lib/welcome-lead-server'
import { welcomeAlertName, welcomeEmailName } from '@/lib/welcome-lead'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'

/** BAHAMAS5 as it was made on Dec 23 2026. */
const LIVE: CouponRow = {
  id: '61f9ff47-6786-4d99-80b3-82e6858b3ea1', code: 'BAHAMAS5', kind: 'percent', value: 5, applies_to: 'both', email: null,
  max_uses: null, uses: 0, uses_per_email: 1, min_total: null, starts_at: '2026-12-23T16:01:57Z', expires_at: null, status: 'active',
}
const INPUT = { email: 'guest@mailbox.org', place: 'explore', page: 'https://mapltoursbahamas.com/explore?utm_source=ig&utm_campaign=dec', country: 'US', nowMs: Date.parse('2026-12-23T18:00:00Z') }

const json = (status: number, body: unknown) => ({ status, body })
const hubCalls = (method?: string) => state.hub.filter((c) => !method || c.method === method)

describe('the welcome code, by email and as a HubSpot lead', () => {
  beforeEach(() => {
    state.coupon = { ...LIVE }
    state.couponError = null
    state.sent = new Set()
    state.sentError = null
    state.emails = []
    state.emailOk = true
    state.hub = []
    state.hubAnswer = (method) => (method === 'GET' ? json(404, { message: 'not found' }) : json(201, { id: '501' }))
    process.env.HUBSPOT_SERVICE_KEY = 'pat-test'
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      state.hub.push({ method, url: String(url), body })
      const a = state.hubAnswer(method, String(url), body)
      return new Response(JSON.stringify(a.body), { status: a.status })
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.HUBSPOT_SERVICE_KEY
  })

  test('the code goes from this site, named once a day per address, and a new guest becomes a lead', async () => {
    expect(await deliverWelcomeCode(INPUT)).toEqual({ ok: true, code: 'BAHAMAS5', mail: 'sent' })
    expect(state.emails).toHaveLength(1)
    const e = state.emails[0]
    expect(e.to).toBe('guest@mailbox.org')
    expect(e.subject).toBe('Your 5% code: BAHAMAS5')
    expect(e.dedupe).toBe(welcomeEmailName('guest@mailbox.org', INPUT.nowMs))
    expect(e.tags).toEqual([{ name: 'category', value: 'welcome_code' }, { name: 'capture', value: 'popup-explore' }])
    expect(e.from).toBeUndefined() // the site's own sender, MAPL Tours Bahamas <contact@mapltoursbahamas.com>
    const html = renderToStaticMarkup(e.react as ReactElement)
    expect(html).toContain('BAHAMAS5')
    expect(html).toContain('5% off a private airport ride or a private tour')

    const post = hubCalls('POST')
    expect(post).toHaveLength(1)
    expect(post[0].url).toBe('https://api.hubapi.com/crm/v3/objects/contacts')
    expect(post[0].body).toEqual({
      properties: {
        email: 'guest@mailbox.org', lifecyclestage: 'lead', hs_lead_status: 'NEW', mapl_source: 'site popup',
        mapl_coupon_code: 'BAHAMAS5', mapl_capture: 'popup-explore', mapl_landing_page: INPUT.page,
        mapl_lead_at: String(INPUT.nowMs), mapl_utm_source: 'ig', mapl_utm_campaign: 'dec', mapl_country: 'US',
      },
    })
  })

  test('a contact HubSpot already has keeps its stage and where it first came from', async () => {
    state.hubAnswer = (method) => (method === 'GET' ? json(200, { id: '77', properties: { email: 'guest@mailbox.org' } }) : json(200, { id: '77' }))
    await deliverWelcomeCode(INPUT)
    const patch = hubCalls('PATCH')
    expect(patch).toHaveLength(1)
    expect(patch[0].url).toBe('https://api.hubapi.com/crm/v3/objects/contacts/guest%40mailbox.org?idProperty=email')
    const props = patch[0].body!.properties as Record<string, string>
    expect(props.mapl_coupon_code).toBe('BAHAMAS5')
    expect(props).not.toHaveProperty('lifecyclestage')
    expect(props).not.toHaveProperty('hs_lead_status')
    expect(props).not.toHaveProperty('mapl_source')
  })

  test('a 409 on create updates the contact HubSpot names', async () => {
    state.hubAnswer = (method) => (method === 'GET' ? json(404, {}) : method === 'POST' ? json(409, { message: 'Contact already exists. Existing ID: 4242' }) : json(200, {}))
    await deliverWelcomeCode(INPUT)
    expect(hubCalls('PATCH').map((c) => c.url)).toEqual(['https://api.hubapi.com/crm/v3/objects/contacts/4242'])
  })

  test('a portal without some of the custom properties still keeps the lead, without them', async () => {
    const missing = 'Property values were not valid: [{"isValid":false,"message":"Property \\"mapl_country\\" does not exist","error":"PROPERTY_DOESNT_EXIST","name":"mapl_country"}]'
    state.hubAnswer = (method, _url, body) => {
      if (method === 'GET') return json(404, {})
      const p = (body?.properties ?? {}) as Record<string, string>
      return 'mapl_country' in p ? json(400, { status: 'error', message: missing, category: 'VALIDATION_ERROR' }) : json(201, { id: '9' })
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect((await deliverWelcomeCode(INPUT)).ok).toBe(true)
    } finally {
      warn.mockRestore()
    }
    const posts = hubCalls('POST')
    expect(posts).toHaveLength(2)
    expect(posts[1].body!.properties).toMatchObject({ email: 'guest@mailbox.org', mapl_coupon_code: 'BAHAMAS5' })
    expect(posts[1].body!.properties).not.toHaveProperty('mapl_country')
  })

  test('a second request for the same address the same Nassau day gets the code but no second email', async () => {
    await deliverWelcomeCode(INPUT)
    expect(await deliverWelcomeCode({ ...INPUT, nowMs: INPUT.nowMs + 3_600_000 })).toEqual({ ok: true, code: 'BAHAMAS5', mail: 'held' })
    expect(state.emails).toHaveLength(1)
    // The next Nassau day is a new day: 05:00 UTC on Dec 24 is midnight in Nassau.
    expect(await deliverWelcomeCode({ ...INPUT, nowMs: Date.parse('2026-12-24T05:30:00Z') })).toEqual({ ok: true, code: 'BAHAMAS5', mail: 'sent' })
    expect(state.emails).toHaveLength(2)
  })

  test('a record of today that cannot be read still sends: Resend drops an exact repeat on its own', async () => {
    state.sentError = { message: 'timeout' }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(await deliverWelcomeCode(INPUT)).toEqual({ ok: true, code: 'BAHAMAS5', mail: 'sent' })
    } finally {
      warn.mockRestore()
    }
    expect(state.emails[0].dedupe).toBe(welcomeEmailName(INPUT.email, INPUT.nowMs))
  })

  test('a made-up address never reaches HubSpot; @example.com is not mailed at all, a Resend test inbox is', async () => {
    expect(await deliverWelcomeCode({ ...INPUT, email: 'alex.morgan@example.com' })).toEqual({ ok: true, code: 'BAHAMAS5', mail: 'test' })
    expect(state.emails).toHaveLength(0)
    expect(await deliverWelcomeCode({ ...INPUT, email: 'delivered@resend.dev' })).toEqual({ ok: true, code: 'BAHAMAS5', mail: 'sent' })
    expect(state.emails).toHaveLength(1)
    expect(state.hub).toHaveLength(0)
  })

  test('HubSpot down, refusing or unset never costs the guest their code', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      state.hubAnswer = () => json(500, {})
      expect((await deliverWelcomeCode(INPUT)).ok).toBe(true)
      vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network') }))
      expect((await deliverWelcomeCode({ ...INPUT, email: 'other@mailbox.org' })).ok).toBe(true)
      delete process.env.HUBSPOT_SERVICE_KEY
      expect((await deliverWelcomeCode({ ...INPUT, email: 'third@mailbox.org' })).ok).toBe(true)
    } finally {
      warn.mockRestore()
    }
    expect(state.emails).toHaveLength(3)
  })

  test('an email that did not go is a failure the guest is told of, and can try again', async () => {
    state.emailOk = false
    expect(await deliverWelcomeCode(INPUT)).toEqual({ ok: false, status: 502 })
    state.emailOk = true
    expect(await deliverWelcomeCode(INPUT)).toEqual({ ok: true, code: 'BAHAMAS5', mail: 'sent' })
  })

  test('a coupon that is not what the popup says hands nothing out, and the office hears once a day what to change', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      state.coupon = { ...LIVE, status: 'paused' }
      expect(await deliverWelcomeCode(INPUT)).toEqual({ ok: false, status: 503 })
      expect(await deliverWelcomeCode({ ...INPUT, email: 'other@mailbox.org' })).toEqual({ ok: false, status: 503 })
    } finally {
      error.mockRestore()
    }
    expect(state.hub).toHaveLength(0)
    expect(state.emails).toHaveLength(1)
    const alert = state.emails[0]
    expect(alert.to).toEqual(['contact@mapltoursbahamas.com'])
    expect(alert.subject).toBe('ACTION NEEDED: the welcome popup cannot hand out BAHAMAS5')
    expect(alert.dedupe).toBe(welcomeAlertName(INPUT.nowMs))
    const html = renderToStaticMarkup(alert.react as ReactElement)
    expect(html).toContain('BAHAMAS5 is paused or void on the Coupons page.')
  })

  test('a coupon that cannot be read is a 503 and no email', async () => {
    state.couponError = { message: 'timeout' }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await deliverWelcomeCode(INPUT)).toEqual({ ok: false, status: 503 })
    } finally {
      error.mockRestore()
    }
    expect(state.emails).toHaveLength(0)
    expect(state.hub).toHaveLength(0)
  })
})
