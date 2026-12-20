import { CONTACT_EMAIL } from './region'

/**
 * Whether this deployment may take money (Dec 12 2026).
 *
 * A card payment becomes a booking in one place only: the Stripe webhook flips the row to paid, and
 * sends the guest's confirmation and the partner's booking alert through Resend. A sister
 * site was once live with neither the webhook's signing secret nor a Resend key. A guest could pay, read
 * "confirmed" on the confirmation page, and the trip never reached the partner, the driver portal or the
 * guest's own profile, and nobody was emailed.
 *
 * So a production deployment takes no payment until both are set. Every route that saves a booking
 * or mints a PaymentIntent refuses first, before any row or intent exists: the tour checkout, the
 * ride checkout (and, through it and lib/agent/payments-flag, the AI assistants' payment tool) and
 * the gift card checkout. The guest reads how to book by email instead.
 *
 * Only production is held: NODE_ENV is 'production' in a `next build` and in the functions Netlify
 * runs it in. The dev server and the tests run without either key and are not gated.
 *
 * Pure (no Stripe, no Supabase), so the pages that describe the agent tools can read it too.
 */

/** What a production deployment needs before it may take money. Names only: never log a value. */
export const PAYMENT_REQUIREMENTS = ['STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY'] as const

export type PaymentsEnv = Partial<Record<'NODE_ENV' | (typeof PAYMENT_REQUIREMENTS)[number], string | undefined>>

/**
 * The settings missing before this deployment may take money: empty when it may, and always empty
 * outside production.
 */
export function missingForPayments(env: PaymentsEnv = runtimeEnv()): string[] {
  if (env.NODE_ENV !== 'production') return []
  return PAYMENT_REQUIREMENTS.filter((name) => !(env[name] ?? '').trim())
}

/** True when this deployment may save a booking and take a payment. */
export function paymentsReady(env: PaymentsEnv = runtimeEnv()): boolean {
  return missingForPayments(env).length === 0
}

/**
 * Read where the request runs. Written out name by name: the build fixes NODE_ENV as it was built,
 * and the two secrets are read from the function's environment each time.
 */
function runtimeEnv(): PaymentsEnv {
  return {
    NODE_ENV: process.env.NODE_ENV,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
  }
}

/** The stable code each refusal carries, for the pages, the agent tools and the logs. */
export const PAYMENTS_NOT_READY = 'payments_not_ready'

/** What a guest reads instead of a payment for a tour or a ride. */
export const PAYMENTS_NOT_READY_MESSAGE = `Online booking opens very soon. Email ${CONTACT_EMAIL} and we will book it for you.`

/** The same for a gift card, which is bought, not booked. */
export const GIFTS_NOT_READY_MESSAGE = `Gift cards go on sale very soon. Email ${CONTACT_EMAIL} and we will set one up for you.`

/** The body of the 503 each route answers: a sentence the guest can act on, and the code. */
export function paymentsNotReadyBody(message: string = PAYMENTS_NOT_READY_MESSAGE): { error: string; code: typeof PAYMENTS_NOT_READY } {
  return { error: message, code: PAYMENTS_NOT_READY }
}
