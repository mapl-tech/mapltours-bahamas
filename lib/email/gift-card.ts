import { createServiceClient } from '@/lib/supabase/service'
import { BRAND } from '@/lib/region'
import { recordSent, sendEmail } from '@/lib/email/send'
import { claimEmailChannel, releaseEmailChannel, whatBecameOf } from '@/lib/email/claim'
import { CONFIRMATION_SEND } from '@/lib/email/confirmation-send'
import GiftCardDelivered from '@/emails/GiftCardDelivered'
import GiftCardReceipt from '@/emails/GiftCardReceipt'

/**
 * Deliver a paid gift card.
 *
 * Two emails: the card itself to the recipient, and a receipt to the buyer
 * (which repeats the code, so a mistyped recipient address is recoverable —
 * otherwise the buyer has paid for something neither party can produce).
 *
 * Delivery is claimed on `delivered_at` before sending, the same pattern the
 * booking emails use, because the Stripe webhook retries on failure and a
 * duplicate "here is your gift" email is confusing and looks like fraud. The
 * receipt is claimed the same way. Either one that did not go is sent by the
 * job that finishes things (lib/unfinished), a claim with no send behind it
 * included.
 *
 * The office's own Re-send, and a corrected address, are not a repeat
 * (`again`): that copy goes whatever the mark says, under a name of its own.
 * Under the first one's name Resend took the same words within a day for a
 * repeat, sent nothing, and answered with the first one's number, so the desk
 * said "sent again" to a friend still waiting (Dec 21 2026).
 *
 * Never throws: the payment has already succeeded by this point, and failing
 * the webhook over an email would have Stripe retry a completed charge.
 */

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type Row = any

const DELIVERY_CHANNEL = 'delivered_at'
const RECEIPT_CHANNEL = 'receipt_sent_at'

export interface GiftEmailResult {
  recipient: 'sent' | 'skipped' | 'failed'
  purchaser: 'sent' | 'skipped' | 'failed'
}

export async function sendGiftCardEmails(giftCardId: string, opts: { again?: string } = {}): Promise<GiftEmailResult> {
  const result: GiftEmailResult = { recipient: 'skipped', purchaser: 'skipped' }
  let deliveryClaim: 'claimed' | 'lost' | 'error'
  let receiptClaim: 'claimed' | 'lost' | 'error'
  /** Our mark on either, should a send have to be taken back. */
  const at = new Date().toISOString()

  try {
    const supabase = createServiceClient()
    const { data, error } = await supabase
      .from('gift_cards')
      .select('id, code, initial_amount, currency, status, recipient_name, recipient_email, purchaser_name, purchaser_email, message, expires_at, delivered_at, receipt_sent_at')
      .eq('id', giftCardId)
      .maybeSingle()

    if (error || !data) {
      console.error('[gift-email] lookup failed', giftCardId, error?.message)
      return { recipient: 'failed', purchaser: 'failed' }
    }

    const card = data as Row

    // Only ever deliver a card that actually got paid for.
    if (card.status !== 'active') {
      console.warn('[gift-email] refusing to deliver a card that is not active', giftCardId, card.status)
      return { recipient: 'skipped', purchaser: 'skipped' }
    }

    const amount = Number(card.initial_amount ?? 0)
    const currency = (card.currency ?? 'USD').toUpperCase()

    // ── The card, to the recipient ──
    const marked = (column: string, name: string, at: string | null) => at
      ? whatBecameOf(supabase, { name, id: giftCardId, column, markedAt: at, table: 'gift_cards' }).then((now) => now !== 'never')
      : Promise.resolve(false)
    const delivery = `gift-delivered/${giftCardId}`
    const receipt = `gift-receipt/${giftCardId}`
    const deliver = (dedupe: string) => sendEmail({
      to: card.recipient_email,
      subject: card.purchaser_name
        ? `${card.purchaser_name} sent you a ${BRAND} gift card`
        : `You have a ${BRAND} gift card`,
      react: GiftCardDelivered({
        code: card.code,
        amount,
        currency,
        recipientName: card.recipient_name,
        senderName: card.purchaser_name,
        message: card.message,
        expiresAt: card.expires_at,
      }),
      tags: [{ name: 'type', value: 'gift-card-delivered' }],
      ...CONFIRMATION_SEND,
      dedupe,
    })
    if (opts.again) {
      const res = await deliver(`${delivery}/${opts.again}`)
      result.recipient = res.ok ? 'sent' : 'failed'
      if (res.ok) {
        // Delivered, whichever copy it was: the job must not send another.
        await recordSent(delivery, res.id)
        const { error: markErr } = await supabase.from('gift_cards').update({ [DELIVERY_CHANNEL]: new Date().toISOString() }).eq('id', giftCardId)
        if (markErr) console.warn('[gift-email] sent again, but not marked', giftCardId, markErr.message)
      }
    } else if (await marked(DELIVERY_CHANNEL, delivery, card.delivered_at)) {
      result.recipient = 'skipped'
    } else if ((deliveryClaim = await claimEmailChannel(supabase, giftCardId, DELIVERY_CHANNEL, 'gift_cards', { at })) === 'error') {
      // An errored claim means NOBODY is sending this card. Reporting it as
      // 'skipped' told activateGiftCard delivery had happened, the webhook
      // answered 200, and the recipient never got their code. 'failed' keeps
      // the retry chain alive: the webhook throws, Stripe redelivers, and the
      // still-null delivered_at lets the next attempt claim and send.
      result.recipient = 'failed'
    } else if (deliveryClaim === 'claimed') {
      const res = await deliver(delivery)
      if (res.ok) {
        result.recipient = 'sent'
      } else {
        await releaseEmailChannel(supabase, giftCardId, DELIVERY_CHANNEL, 'gift_cards', at)
        result.recipient = 'failed'
      }
    }

    // ── Receipt, to the buyer ──
    // Claimed like the delivery is. Stripe redelivers succeeded events, and
    // without a claim the buyer got a fresh "here is the code" email every
    // time — which reads like a duplicate charge.
    if (!card.purchaser_email || (await marked(RECEIPT_CHANNEL, receipt, card.receipt_sent_at))) {
      result.purchaser = 'skipped'
    } else if ((receiptClaim = await claimEmailChannel(supabase, giftCardId, RECEIPT_CHANNEL, 'gift_cards', { at })) !== 'claimed') {
      // 'lost' is a duplicate delivery already sending it; 'error' is nobody
      // sending it, and the job comes back for it.
      result.purchaser = receiptClaim === 'error' ? 'failed' : 'skipped'
    } else {
      const res = await sendEmail({
        to: card.purchaser_email,
        subject: `Your gift card for ${card.recipient_name ?? card.recipient_email}`,
        react: GiftCardReceipt({
          code: card.code,
          amount,
          currency,
          recipientName: card.recipient_name,
          recipientEmail: card.recipient_email,
          expiresAt: card.expires_at,
        }),
        tags: [{ name: 'type', value: 'gift-card-receipt' }],
        ...CONFIRMATION_SEND,
        dedupe: receipt,
      })
      if (res.ok) {
        result.purchaser = 'sent'
      } else {
        await releaseEmailChannel(supabase, giftCardId, RECEIPT_CHANNEL, 'gift_cards', at)
        result.purchaser = 'failed'
      }
    }

    return result
  } catch (err) {
    console.error('[gift-email] threw', giftCardId, err instanceof Error ? err.message : 'unknown')
    return { recipient: 'failed', purchaser: 'failed' }
  }
}
