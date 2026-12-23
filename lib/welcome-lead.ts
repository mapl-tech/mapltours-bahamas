import { createHash } from 'node:crypto'
import { localDateKey } from './local-time'
import { WELCOME_CODE, WELCOME_PERCENT } from './region'
import type { CouponRow } from './coupons'

/**
 * The rules of the welcome popup's sign-up (app/api/lead, lib/welcome-lead-server), pure so they are tested on their
 * own. The guest leaves an address; the code comes by email, from this site, at most once a day per address; the address
 * becomes a lead in this site's own HubSpot. Nothing here is a sister site's: the MAPL Tours Jamaica popup's sign-up
 * (its bio site) sends JAMAICA5 and keeps Jamaica's list.
 */

/** HubSpot's mapl_source for a contact the popup made (the booking sync writes "booking"). */
export const LEAD_SOURCE = 'site popup'

/**
 * The welcome email's name: its row in sent_emails once Resend has it, and the stem of its Resend idempotency key. One
 * a day per address, the day being Nassau's. The address goes in as a hash, never as itself.
 */
export function welcomeEmailName(email: string, nowMs: number): string {
  const who = createHash('sha256').update(`welcome-code:${email.trim().toLowerCase()}`).digest('hex').slice(0, 24)
  return `welcome-code/${who}/${localDateKey(nowMs)}`
}

/** The office's alert that the popup could not hand the code out: once a day at most. */
export function welcomeAlertName(nowMs: number): string {
  return `ops/welcome-code-off/${localDateKey(nowMs)}`
}

export type WelcomeCodeProblem =
  | 'missing'
  | 'not_active'
  | 'not_started'
  | 'has_end_date'
  | 'used_up'
  | 'other_offer'
  | 'not_rides_and_tours'
  | 'one_address'
  | 'minimum'

/**
 * Why the coupon no longer is what the popup and its email say ("5% off your first ride or tour", "Once per email, no
 * expiry", "It takes 5% off a tour or an airport ride"), or null when it is. A code paused, ended or changed on the
 * Coupons page is not handed out with words that are no longer true.
 */
export function welcomeCodeProblem(row: CouponRow | null | undefined, nowMs: number): WelcomeCodeProblem | null {
  if (!row || row.code !== WELCOME_CODE) return 'missing'
  if (row.status !== 'active') return 'not_active'
  if (row.starts_at && Date.parse(row.starts_at) > nowMs) return 'not_started'
  if (row.expires_at) return 'has_end_date'
  if (row.max_uses != null && Number(row.uses) >= Number(row.max_uses)) return 'used_up'
  if (row.kind !== 'percent' || Number(row.value) !== WELCOME_PERCENT) return 'other_offer'
  if (row.applies_to !== 'both') return 'not_rides_and_tours'
  if (row.email) return 'one_address'
  if (row.min_total != null && Number(row.min_total) > 0) return 'minimum'
  return null
}

/** The problem in the office's words, with what to do about it. */
export const PROBLEM_WORDS: Record<WelcomeCodeProblem, string> = {
  missing: `There is no coupon called ${WELCOME_CODE} on the Coupons page.`,
  not_active: `${WELCOME_CODE} is paused or void on the Coupons page.`,
  not_started: `${WELCOME_CODE} has a start date that has not come yet.`,
  has_end_date: `${WELCOME_CODE} has an end date, and the popup says "no expiry".`,
  used_up: `${WELCOME_CODE} has reached its overall limit of uses.`,
  other_offer: `${WELCOME_CODE} no longer takes ${WELCOME_PERCENT}% off, and the popup says it does.`,
  not_rides_and_tours: `${WELCOME_CODE} no longer applies to both rides and tours, and the popup says it does.`,
  one_address: `${WELCOME_CODE} is limited to one email address.`,
  minimum: `${WELCOME_CODE} has a minimum total, and the popup does not mention one.`,
}

/** The utm_ tags of the page the guest was on, as HubSpot's mapl_utm_ properties. */
export function utmFromPage(page: string): Record<string, string> {
  const out: Record<string, string> = {}
  let url: URL
  try { url = new URL(page) } catch { return out }
  for (const k of ['source', 'medium', 'campaign', 'content'] as const) {
    const v = url.searchParams.get(`utm_${k}`)?.trim()
    if (v) out[`mapl_utm_${k}`] = v.slice(0, 100)
  }
  return out
}

/**
 * The lead's own properties, for a new contact and an existing one alike (scripts/hubspot-setup.mjs made them). Neither
 * the lifecycle stage nor mapl_source is here: both are written only when the contact is new, so a guest who has booked
 * stays a customer and keeps where they first came from.
 */
export function leadProperties(input: { code: string; capture: string; page: string; atMs: number; country: string | null }): Record<string, string> {
  return {
    mapl_coupon_code: input.code,
    mapl_capture: input.capture.slice(0, 40),
    ...(input.page ? { mapl_landing_page: input.page.slice(0, 300) } : {}),
    mapl_lead_at: String(input.atMs),
    ...utmFromPage(input.page),
    ...(input.country ? { mapl_country: input.country } : {}),
  }
}

/**
 * The properties HubSpot refused because the portal does not have them (a 400 naming PROPERTY_DOESNT_EXIST), so the
 * rest can be saved without them. Only names that were sent count.
 */
export function missingProperties(message: unknown, sent: Record<string, string>): string[] {
  const text = typeof message === 'string' ? message : ''
  if (!/PROPERTY_DOESNT_EXIST|does not exist/.test(text)) return []
  return Object.keys(sent).filter((k) => new RegExp(`\\\\?"${k}\\\\?"`).test(text))
}
