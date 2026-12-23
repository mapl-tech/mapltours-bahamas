import { BRAND } from './region'

/**
 * The "trip tips" box beside the welcome code.
 *
 * The box starts unticked for everyone (the owner's rule): a pre-ticked box is
 * consent by default, a manipulative pattern. Only the guest's own tick is a
 * yes from this site's pages. A pre-tick sent by anything else counts only
 * where it is lawful (the US) and nowhere else: Canada's CASL and the UK's
 * PECR never accept one.
 *
 * Nothing on this site records the yes yet: the tips need a sign-up that writes
 * HubSpot mapl_tips and a Resend "Trip tips" segment (TIPS_SEGMENT_ID) before
 * they can send. Whatever records it keeps these same two rules.
 */
export const TIPS_LABEL = `Send me trip tips from ${BRAND}, about twice a month. Unsubscribe anytime.`
/**
 * The first tip (lib/trip-tips/plan.ts) goes two days after the yes. True only
 * once the daily job sends: ship this line in the release that sets
 * TRIP_TIPS_ENABLED=1, not before.
 */
export const TIPS_ON_LINE = 'Trip tips are on. The first one comes in a couple of days.'
/**
 * Whether the welcome popup offers the box at all. Off: nothing records the yes and the daily job does not send
 * (TRIP_TIPS_ENABLED), so the box would promise mail that never comes. The popup went live without it on Dec 23 2026
 * (the owner agreed to "the 'send me trip tips' box hidden"). Turn it on in the release that records the yes.
 */
export const TIPS_SIGNUP_OPEN = false

/** What the box looked like before the visitor touched it. */
export type TipsDefault = 'checked' | 'unchecked'

/** An ISO 3166 alpha-2 code in upper case, or null for anything else. */
export function normaliseCountry(country: unknown): string | null {
  if (typeof country !== 'string') return null
  const c = country.trim().toUpperCase()
  return /^[A-Z]{2}$/.test(c) ? c : null
}

/** Whether the box starts ticked: never, for any country. The argument is
 *  kept so a call site reads the same whichever way the rule points. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function tipsDefaultFor(_country?: string | null): boolean {
  return false
}

/** Where a box that arrived ticked may still count as consent: exactly the US; unknown is never the US. */
export function pretickLawful(country: string | null | undefined): boolean {
  return normaliseCountry(country) === 'US'
}

/**
 * Whether a submission is consent we may act on: the box was ticked, and
 * either the visitor ticked it themselves or the pre-tick was lawful where
 * they are. A pre-ticked box from outside the US never counts, even if a
 * client sends one (a stale page, a hand-made request).
 */
export function tipsConsentValid(input: {
  optIn: unknown
  defaultShown: unknown
  country: string | null | undefined
}): boolean {
  return input.optIn === true && (input.defaultShown === 'unchecked' || pretickLawful(input.country))
}
