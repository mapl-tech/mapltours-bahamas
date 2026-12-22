import { NextResponse, type NextRequest } from 'next/server'
import Stripe from 'stripe'
import { createServiceClient } from '@/lib/supabase/service'
import { activateGiftCard } from '@/lib/gift-activation'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { requestHoldsSecret } from '@/lib/confirm-proof-server'
import { readTwice } from '@/lib/read-twice'
import { isGiftPaymentKind } from '@/lib/gift-cards'
import { isUuid } from '@/lib/uuid'
import { CONTACT_EMAIL } from '@/lib/region'

/**
 * Show the buyer the code they just paid for.
 *
 * This exists because every other route the code could take out of the system
 * can fail: the recipient's address may be mistyped, the buyer's receipt is
 * only as good as the address they gave, and a webhook can be slow or (in
 * development) absent entirely. Without this, a customer can be charged for a
 * card whose code exists only in a database row nobody can reach.
 *
 * Authorisation is the PaymentIntent itself. The caller must present a
 * PaymentIntent id that (a) Stripe reports as succeeded, and (b) carries this
 * exact gift card in its metadata. Someone who did not complete the payment
 * has no such id, and a PaymentIntent id for a different purchase resolves to
 * a different card. That is the same standard the booking confirmation page
 * uses, applied to a secret that is worth money.
 *
 * It also ACTIVATES the card if the webhook has not arrived yet, so the
 * confirmation screen is never ahead of reality.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

export async function POST(req: NextRequest) {
  const ip = getIp(req as never)
  if (rateLimit(ip, { bucket: 'gift-reveal', max: 20, windowMs: 60_000 })) {
    return NextResponse.json({ error: 'Too many attempts. Please wait a moment.' }, { status: 429 })
  }

  let paymentIntentId = ''
  try {
    paymentIntentId = String((await req.json())?.paymentIntentId ?? '').trim()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }
  if (!/^pi_[A-Za-z0-9_]+$/.test(paymentIntentId)) {
    return NextResponse.json({ error: 'Invalid payment reference.' }, { status: 400 })
  }

  // Without proof, the answer is the same whether the id exists, is a gift
  // purchase, or is anything else: a leaked id confirms nothing.
  const NO_PROOF =
    `For security, a gift code only shows in the browser that paid for it. Check the email we sent, or write to ${CONTACT_EMAIL} and we will resend it.`

  let pi: Stripe.PaymentIntent
  try {
    pi = await stripe.paymentIntents.retrieve(paymentIntentId)
  } catch (e) {
    // No such intent reads as no proof; Stripe being unreachable is ours to say.
    if ((e as { type?: string } | null)?.type === 'StripeInvalidRequestError') {
      return NextResponse.json({ error: NO_PROOF }, { status: 403 })
    }
    return NextResponse.json({ error: 'We could not check that payment just now. Please try again in a moment.' }, { status: 503 })
  }

  // Only the browser that paid may see the code (Oct 31 2026). It holds the
  // intent's client secret in the HttpOnly proof cookie: the middleware keeps
  // it there from Stripe's redirect return, and StripePaymentPanel hands it
  // over the same way after a payment that needed no redirect. A payment id
  // alone, from an analytics report, a history entry or a shared link, no
  // longer unlocks a spendable code or the recipient's address. The code still
  // reaches the recipient and the buyer by email either way. Checked before
  // anything else about the payment is said.
  if (!requestHoldsSecret(req, pi.client_secret)) {
    return NextResponse.json({ error: NO_PROOF }, { status: 403 })
  }

  // This site's own kind (lib/gift-cards isGiftPaymentKind).
  if (!isGiftPaymentKind(pi.metadata?.kind)) {
    return NextResponse.json({ error: 'That payment is not a gift card.' }, { status: 400 })
  }
  // A card id that is not a UUID is no card of ours (lib/uuid).
  const giftId = isUuid(pi.metadata?.gift_card_id) ? pi.metadata.gift_card_id : null
  if (!giftId) {
    return NextResponse.json({ error: 'That payment is not linked to a gift card.' }, { status: 400 })
  }

  if (pi.status !== 'succeeded') {
    // Not paid for, so there is nothing to reveal. Report the status so the UI
    // can distinguish "still processing" from "it failed".
    return NextResponse.json({ ready: false, status: pi.status })
  }

  // The PaymentIntent id is NOT a secret, and this route hands back a bearer
  // instrument. Stripe appends `payment_intent` to the return URL, so the id
  // sits in /gifts?payment_intent=pi_... and from there it reaches the browser
  // history, any shared link, and Google Analytics and Ads, because gtag's
  // default page_view sends the whole location and nothing overrides
  // page_location. Anyone who can read those reports could replay the id here
  // and walk off with a spendable code plus the recipient's email address.
  //
  // The legitimate buyer arrives within seconds of paying. Nobody else needs
  // this endpoint at all: the card is emailed to the recipient, and the
  // purchaser gets their own copy. So the reveal is bound to a short window
  // after the charge, which removes the permanent exposure without changing
  // anything the real buyer experiences.
  const REVEAL_WINDOW_MIN = 30
  const ageMin = (Date.now() / 1000 - pi.created) / 60
  if (ageMin > REVEAL_WINDOW_MIN) {
    return NextResponse.json(
      {
        error:
          `For security we only show a gift code right after purchase. Check the email we sent, or write to ${CONTACT_EMAIL} and we will resend it.`,
      },
      { status: 410 },
    )
  }

  // Paid. Make sure the card is live even if the webhook has not landed —
  // idempotent, and it also (re)attempts the delivery emails.
  try {
    await activateGiftCard(giftId, pi.id)
  } catch (err) {
    console.error('[gift-reveal] activation failed', giftId, err instanceof Error ? err.message : err)
    // Fall through: the code is still worth showing, and the webhook retries.
  }

  const supabase = createServiceClient()
  const { data: card, error: cardErr } = await readTwice(() => supabase
    .from('gift_cards')
    .select('code, initial_amount, balance, currency, status, recipient_email, expires_at, delivered_at')
    .eq('id', giftId)
    .maybeSingle())

  // They have paid, and "we could not find that gift card" is not what that means.
  if (cardErr) {
    console.error('[gift-reveal] a card that is paid for could not be read', giftId, cardErr.message)
    return NextResponse.json({ error: `Your payment went through, and the gift card is on its way by email. We cannot show its code here just now. If it does not arrive, write to ${CONTACT_EMAIL}.` }, { status: 503 })
  }
  if (!card) {
    return NextResponse.json({ error: 'We could not find that gift card.' }, { status: 404 })
  }

  return NextResponse.json({
    ready: true,
    code: card.code,
    amount: Number(card.initial_amount),
    currency: (card.currency ?? 'USD').toUpperCase(),
    recipientEmail: card.recipient_email,
    expiresAt: card.expires_at,
    delivered: !!card.delivered_at,
  })
}
