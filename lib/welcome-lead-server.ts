import 'server-only'
import { createElement } from 'react'
import { createServiceClient } from '@/lib/supabase/service'
import { COUPON_COLS } from '@/lib/coupon-lookup'
import type { CouponRow } from '@/lib/coupons'
import { readTwice } from '@/lib/read-twice'
import { operatorAlertRecipients, sendEmail } from '@/lib/email/send'
import { resolveOpsRecipients } from '@/lib/email/booking'
import { isTestAddress } from '@/lib/test-address'
import { WELCOME_CODE, WELCOME_PERCENT } from '@/lib/region'
import {
  LEAD_SOURCE,
  PROBLEM_WORDS,
  leadProperties,
  missingProperties,
  welcomeAlertName,
  welcomeCodeProblem,
  welcomeEmailName,
  type WelcomeCodeProblem,
} from '@/lib/welcome-lead'
import WelcomeCode from '@/emails/WelcomeCode'
import OpsAlert from '@/emails/OpsAlert'

/**
 * The welcome popup's sign-up, this site's own (it replaced a relay to a lead function nobody had built: Dec 23 2026).
 *
 *  1. The coupon is read, twice if the first read fails, and must still be what the popup says (lib/welcome-lead
 *     welcomeCodeProblem). If it is not, nobody is promised it: the guest is told it could not be sent, and the office
 *     is emailed once a day what to change on the Coupons page.
 *  2. One code email a day per address (sent_emails, by a hashed name): anyone can type anyone's address. A repeat the
 *     same day still gets the code on the page, but no email. A failed read of that record sends anyway: Resend's own
 *     key (the same name and message) drops an exact repeat inside a day.
 *  3. The email and the HubSpot lead go together. A made-up address (lib/test-address) never reaches HubSpot, and an
 *     @example.com one is not mailed at all: nobody can receive it, and its bounce would count against our domain.
 *     HubSpot is best effort: a guest who got their code is not told it failed because the CRM was slow.
 */

export type Delivery =
  | { ok: true; code: string; mail: 'sent' | 'held' | 'test' }
  | { ok: false; status: 502 | 503 }

const HUBSPOT = 'https://api.hubapi.com/crm/v3/objects/contacts'
const HUBSPOT_CALL_MS = 3_000
const HUBSPOT_TOTAL_MS = 6_500
const EMAIL_MS = 6_000

export async function deliverWelcomeCode(input: {
  email: string
  place: string
  page: string
  country: string | null
  nowMs: number
}): Promise<Delivery> {
  const svc = createServiceClient()
  const { data: row, error } = await readTwice(() => svc.from('coupons').select(COUPON_COLS).eq('code', WELCOME_CODE).maybeSingle<CouponRow>())
  if (error) {
    console.error('[lead] could not read the welcome code', { error: error.message })
    return { ok: false, status: 503 }
  }
  const problem = welcomeCodeProblem(row, input.nowMs)
  if (problem || !row) {
    console.error('[lead] the welcome code is not what the popup says; nothing handed out', { problem })
    await alertOffice(svc, problem ?? 'missing', input.nowMs)
    return { ok: false, status: 503 }
  }

  const name = welcomeEmailName(input.email, input.nowMs)
  const sentToday = await readTwice(() => svc.from('sent_emails').select('name').eq('name', name).maybeSingle())
  if (sentToday.error) console.warn('[lead] could not read whether the code went today; sending', { error: sentToday.error.message })
  const held = !sentToday.error && !!sentToday.data
  const madeUp = isTestAddress(input.email)
  const undeliverable = /@example\.com$/i.test(input.email)

  const capture = `popup-${input.place}`
  const key = process.env.HUBSPOT_SERVICE_KEY
  const crm = madeUp || !key
    ? Promise.resolve('skipped' as const)
    : withDeadline(upsertLead(key, input.email, leadProperties({ code: row.code, capture, page: input.page, atMs: input.nowMs, country: input.country })), HUBSPOT_TOTAL_MS)
  const mail: Promise<'sent' | 'held' | 'test' | 'failed'> = held
    ? Promise.resolve('held')
    : undeliverable
      ? Promise.resolve('test')
      : sendEmail({
          to: input.email,
          subject: `Your ${WELCOME_PERCENT}% code: ${row.code}`,
          react: createElement(WelcomeCode, { code: row.code, percent: WELCOME_PERCENT }),
          tags: [{ name: 'category', value: 'welcome_code' }, { name: 'capture', value: capture }],
          dedupe: name,
          timeoutMs: EMAIL_MS,
        }).then((r) => (r.ok ? 'sent' : 'failed'))

  const [lead, sent] = await Promise.all([crm, mail])
  if (lead === 'failed') console.warn('[lead] the HubSpot contact was not saved', { capture })
  if (sent === 'failed') return { ok: false, status: 502 }
  return { ok: true, code: row.code, mail: sent }
}

/** Tell the office, once a day, that the popup cannot hand the code out, and what to change. */
async function alertOffice(svc: ReturnType<typeof createServiceClient>, problem: WelcomeCodeProblem, nowMs: number): Promise<void> {
  const name = welcomeAlertName(nowMs)
  const { data: told, error } = await svc.from('sent_emails').select('name').eq('name', name).maybeSingle()
  if (!error && told) return
  const to = operatorAlertRecipients(resolveOpsRecipients(), 'ops')
  if (!to.length) {
    console.error('[lead] welcome code alert dropped: no operations inbox')
    return
  }
  const r = await sendEmail({
    to,
    subject: `ACTION NEEDED: the welcome popup cannot hand out ${WELCOME_CODE}`,
    react: createElement(OpsAlert, {
      title: `The welcome popup cannot hand out ${WELCOME_CODE}`,
      body: `${PROBLEM_WORDS[problem]} Until it is fixed, every guest who asks the popup for the code is told it could not be sent, and nobody is promised a discount that is not there. Open Admin, then Coupons, and make ${WELCOME_CODE} active again as the popup describes it: ${WELCOME_PERCENT}% off rides and tours, for anyone, with no end date and no minimum. Or ask for the popup's words to be changed.`,
      lines: [`Coupon: ${WELCOME_CODE}`, `Problem: ${problem}`],
    }),
    dedupe: name,
    timeoutMs: 5_000,
  })
  if (!r.ok) console.error('[lead] welcome code alert not sent', { error: r.error })
}

type Reply = { ok: boolean; status: number; j: Record<string, unknown> }

/** One HubSpot call. Never throws: a network error or a timeout is status 0. */
async function hub(key: string, method: string, url: string, body?: unknown): Promise<Reply> {
  try {
    const r = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(HUBSPOT_CALL_MS),
      cache: 'no-store',
    })
    const text = await r.text()
    let j: Record<string, unknown> = {}
    try { j = text ? (JSON.parse(text) as Record<string, unknown>) : {} } catch { j = {} }
    return { ok: r.ok, status: r.status, j }
  } catch {
    return { ok: false, status: 0, j: {} }
  }
}

/** Send, and if the portal lacks some of the custom properties, send once more without them, so the lead is kept. */
async function tolerant(send: (props: Record<string, string>) => Promise<Reply>, props: Record<string, string>): Promise<Reply> {
  const first = await send(props)
  if (first.ok || first.status !== 400) return first
  const missing = missingProperties(first.j.message, props)
  if (!missing.length) return first
  console.warn(`[lead] HubSpot lacks ${missing.join(', ')}; run node scripts/hubspot-setup.mjs. Saved the rest.`)
  return send(Object.fromEntries(Object.entries(props).filter(([k]) => !missing.includes(k))))
}

/**
 * The guest as a HubSpot lead. A new contact is a lead (lifecycle stage and lead status, and where they came from); an
 * existing one keeps its stage and its source and gets the capture details. A 409 on create names the contact the
 * lookup missed, which is then updated.
 */
async function upsertLead(key: string, email: string, props: Record<string, string>): Promise<'created' | 'updated' | 'failed'> {
  const byEmail = `${HUBSPOT}/${encodeURIComponent(email)}?idProperty=email`
  const found = await hub(key, 'GET', `${byEmail}&properties=email`)
  if (found.ok) return (await tolerant((p) => hub(key, 'PATCH', byEmail, { properties: p }), props)).ok ? 'updated' : 'failed'
  if (found.status !== 404) return 'failed'
  const created = await tolerant(
    (p) => hub(key, 'POST', HUBSPOT, { properties: { email, lifecyclestage: 'lead', hs_lead_status: 'NEW', ...p } }),
    { mapl_source: LEAD_SOURCE, ...props },
  )
  if (created.ok) return 'created'
  if (created.status === 409) {
    const id = /Existing ID:\s*(\d+)/.exec(String(created.j.message ?? ''))?.[1]
    if (id) return (await tolerant((p) => hub(key, 'PATCH', `${HUBSPOT}/${id}`, { properties: p }), props)).ok ? 'updated' : 'failed'
  }
  return 'failed'
}

async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | 'failed'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'failed'>((resolve) => { timer = setTimeout(() => resolve('failed'), ms) })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}
