'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Elements, ExpressCheckoutElement, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import type { StripeElementsOptions, StripeExpressCheckoutElementClickEvent, StripeExpressCheckoutElementConfirmEvent, StripeExpressCheckoutElementReadyEvent } from '@stripe/stripe-js'
import { Lock } from 'lucide-react'
import { getStripe } from '@/lib/stripe'
import { setPaymentInFlight } from '@/lib/payment-lock'
import type { CheckoutIntentResult } from '@/lib/checkout-form'
import { forgetPurchaseMatch, rememberPurchaseMatch } from '@/lib/analytics'
import type { MatchInput } from '@/lib/meta-match'
import { payableIntent, type SendOptions } from './intent-session'

/**
 * Card fields and wallet buttons that are on the page BEFORE anything exists
 * on the server.
 *
 * Stripe's deferred-intent flow: the Payment Element mounts with only an
 * amount and currency, so the guest sees and fills the card form as part of
 * the one page. When they tap Pay we validate our own form, let Stripe
 * validate the card (elements.submit), then create the pending booking and
 * PaymentIntent with the same server call the two-step checkout used, size
 * the elements to the server's amount, and confirm. Nothing in the money
 * path changed: the server still prices the cart, owns the booking row and
 * mints the intent; this only moves when the card fields appear.
 *
 * Apple Pay, Google Pay and Link sit above the card fields (a wallet collapses
 * the card form into one confirmation), and the row only renders when the
 * browser actually offers one, so nobody sees an empty row.
 */

/** An intent to confirm, a page to go to, or a refusal (lib/checkout-form). */
export type IntentResult = CheckoutIntentResult

export interface DeferredPaymentPanelProps {
  /** What the guest will be charged, in cents. Below Stripe's $0.50 minimum means "nothing to charge". */
  amountCents: number
  returnUrl: string
  payLabel: string
  /** The page's own form gate. Must focus its own errors. False aborts the tap. */
  validate: () => boolean
  /**
   * Creates (or reuses) the pending booking and PaymentIntent on the server.
   * `fresh` asks again past the page's cached intent, which Stripe has
   * reported it will no longer confirm (see payableIntent).
   */
  createIntent: (opts?: SendOptions) => Promise<IntentResult>
  /** Runs after Stripe confirms, before navigating to the confirmation page. */
  onPaid?: () => Promise<void> | void
  /** Hands the pay action to the page so a sticky bar can trigger it. */
  registerPay?: (fn: (() => void) | null) => void
  /** Prefills the card form's billing details from the contact fields. */
  billing?: { name?: string; email?: string; phone?: string }
  /**
   * The guest's contact details, kept in this tab for the confirmation
   * page's Meta pixel (lib/analytics rememberPurchaseMatch) just before the
   * panel confirms or leaves for the confirmation page. Sent nowhere by the
   * panel, and never able to stop a payment.
   */
  purchaseMatch?: MatchInput
  /** Rendered between the card fields and the pay button (the terms line). */
  children?: ReactNode
  /** Rendered under the pay button (reassurance). */
  footer?: ReactNode
  /** A message from the page that should show in the panel's error slot. */
  externalError?: string | null
  /** The amount Stripe will really charge, once the intent exists (dollars). */
  onAmountResolved?: (usd: number) => void
}

const APPEARANCE: StripeElementsOptions['appearance'] = {
  theme: 'stripe',
  variables: {
    colorPrimary: '#171614',
    colorBackground: '#ffffff',
    colorText: '#171614',
    colorDanger: '#b00020',
    fontFamily: 'DM Sans, sans-serif',
    fontSizeBase: '16px',
    borderRadius: '12px',
    spacingUnit: '4px',
  },
  rules: {
    '.Input': { border: '1px solid rgba(23,22,20,0.16)', padding: '14px', fontSize: '16px' },
    '.Input:focus': { borderColor: '#171614', boxShadow: '0 0 0 3px rgba(23,22,20,0.06)' },
    '.Label': { fontWeight: '600', fontSize: '13px', marginBottom: '6px', color: '#5E5C57' },
    '.Tab': { borderRadius: '12px', border: '1px solid rgba(23,22,20,0.10)' },
    '.Tab--selected': { borderColor: '#171614', backgroundColor: '#171614', color: '#fff' },
  },
}

/** How long the card form may take to appear before the page says so and offers a reload. */
const CARD_FORM_PATIENCE_MS = 12_000

const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

const FONTS: StripeElementsOptions['fonts'] = [
  { cssSrc: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&display=swap' },
]

export default function DeferredPaymentPanel(props: DeferredPaymentPanelProps) {
  const chargeable = props.amountCents >= 50
  // react-stripe-js calls elements.update() when these change, so the card
  // form always reflects the live total (gift card applied, party changed).
  const options = useMemo<StripeElementsOptions>(
    () => ({
      mode: 'payment',
      amount: Math.max(50, props.amountCents),
      currency: 'usd',
      // No paymentMethodTypes here: the server mints the intent with
      // automatic payment methods, and Stripe refuses to confirm details
      // collected under one configuration against an intent made with the
      // other. The Dashboard's method list applies to both sides.
      appearance: APPEARANCE,
      fonts: FONTS,
    }),
    [props.amountCents],
  )
  if (!chargeable) return <NothingToCharge {...props} />
  return (
    <Elements stripe={getStripe()} options={options}>
      <PayForm {...props} />
    </Elements>
  )
}

/** The latest value of a prop, readable from a callback without re-creating it. */
function useLatestRef<T>(value: T) {
  const ref = useRef(value)
  useEffect(() => { ref.current = value })
  return ref
}

/** The booking a confirmation address names (?booking_id=), on the gift-covered and already-paid paths. */
function bookingIdIn(url: string): string | null {
  try { return new URL(url, window.location.origin).searchParams.get('booking_id') } catch { return null }
}

function useBusy(onChange?: (b: boolean) => void) {
  const [busy, setBusyState] = useState(false)
  const setBusy = useCallback((b: boolean) => {
    setBusyState(b)
    setPaymentInFlight(b)
    onChange?.(b)
  }, [onChange])
  useEffect(() => () => setPaymentInFlight(false), [])
  return [busy, setBusy] as const
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div role="alert" style={{
      marginTop: 12, padding: '12px 14px', borderRadius: 'var(--r-md)',
      background: 'rgba(176,0,32,0.05)', border: '1px solid rgba(176,0,32,0.18)',
      fontSize: 13, lineHeight: 1.45, color: '#b00020', fontFamily: 'var(--font-dm-sans)',
      display: 'flex', alignItems: 'flex-start', gap: 8,
    }}>
      <span aria-hidden style={{ flexShrink: 0 }}>&#9888;</span>
      <span>{message}</span>
    </div>
  )
}

function PayButton({ label, busy, disabled, onClick }: { label: string; busy: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="btn-primary opc-pay opc-num"
      onClick={onClick}
      disabled={disabled || busy}
      data-checkout-cta
      style={{ width: '100%', height: 56, fontSize: 16, fontWeight: 700, marginTop: 18, letterSpacing: '-0.01em', opacity: busy ? 0.7 : 1, cursor: busy ? 'progress' : 'pointer', boxShadow: busy ? 'none' : '0 6px 18px -6px rgba(23,22,20,0.35)' }}
    >
      {busy ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span aria-hidden style={{ width: 16, height: 16, border: '2px solid rgba(255,255,255,0.35)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.6s linear infinite', display: 'inline-block' }} />
          Confirming…
        </span>
      ) : (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Lock size={15} /> {label}</span>
      )}
    </button>
  )
}

/** Fully covered by a gift card: no card form, one button, same server call. */
function NothingToCharge({ payLabel, validate, createIntent, onPaid, registerPay, purchaseMatch, children, footer, externalError }: DeferredPaymentPanelProps) {
  const [busy, setBusy] = useBusy()
  const [error, setError] = useState<string | null>(null)
  const matchRef = useLatestRef(purchaseMatch)
  const complete = useCallback(async () => {
    if (busy || !validate()) return
    setBusy(true); setError(null)
    try {
      const res = await createIntent()
      if ('navigate' in res) { rememberPurchaseMatch(bookingIdIn(res.navigate), matchRef.current); await onPaid?.(); window.location.assign(res.navigate); return }
      // A refusal hands the button back. It used to stay on "Confirming…"
      // for good, and a reward conflict on a cart the gift card still covers
      // keeps this component mounted, so the guest could never tap again.
      if ('error' in res) { setError(res.shownOnPage ? null : res.error); setBusy(false); return }
      // The server found something left to charge (the gift balance moved
      // underneath us). This component is about to be replaced by the card
      // form, so the page says so through externalError rather than here.
      setBusy(false)
    } catch {
      setError('Something went wrong. Please try again.')
      setBusy(false)
    }
  }, [busy, validate, createIntent, onPaid, setBusy, matchRef])
  useEffect(() => { registerPay?.(complete); return () => registerPay?.(null) }, [registerPay, complete])
  const shown = error ?? externalError ?? null
  return (
    <div>
      <p style={{ fontFamily: 'var(--font-dm-sans)', fontSize: 15, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
        Your gift card covers this booking in full. No card is needed.
      </p>
      {children}
      {shown && <ErrorBox message={shown} />}
      <PayButton label={payLabel} busy={busy} disabled={false} onClick={complete} />
      {footer}
    </div>
  )
}

function PayForm({ amountCents, returnUrl, payLabel, validate, createIntent, onPaid, onAmountResolved, registerPay, billing, purchaseMatch, children, footer, externalError }: DeferredPaymentPanelProps) {
  const stripe = useStripe()
  const elements = useElements()
  const matchRef = useLatestRef(purchaseMatch)
  const [busy, setBusy] = useBusy()
  const [error, setError] = useState<string | null>(null)
  const [walletReady, setWalletReady] = useState(false)
  const [cardReady, setCardReady] = useState(false)
  // Stripe's script failed to load, or is taking far too long (a dropped
  // connection, a blocker). Nothing retries it, and the page used to sit on
  // "Loading secure card form…" with Pay disabled for good, saying nothing.
  const [cardSlow, setCardSlow] = useState(false)
  useEffect(() => {
    if (cardReady) { setCardSlow(false); return }
    const t = setTimeout(() => setCardSlow(true), CARD_FORM_PATIENCE_MS)
    return () => clearTimeout(t)
  }, [cardReady])
  const busyRef = useRef(false)
  // The total each wallet's sheet showed when it was opened (see
  // onWalletClick), by wallet: Link's window can stay open while the guest
  // taps Apple Pay or Google Pay at a newer total, and an approval in Link
  // must still be held to what Link showed. lastWalletAmount covers a confirm
  // whose wallet type was never seen at a tap.
  const walletAmount = useRef<Record<string, number>>({})
  const lastWalletAmount = useRef<number | null>(null)

  const leaving = useRef(false)
  const pay = useCallback(async (wallet?: StripeExpressCheckoutElementConfirmEvent) => {
    // A wallet that arrives while another payment is running (or has already
    // gone through) must still be told no. Link opens in its own window, so
    // the page stays usable behind it: a guest can pay by card there and then
    // approve in Link, and without this the Link window spins forever.
    if (!stripe || !elements || busyRef.current || leaving.current) { wallet?.paymentFailed({ reason: 'fail' }); return }
    setError(null)
    if (!validate()) { wallet?.paymentFailed({ reason: 'fail', message: 'Some details are missing on the page.' }); return }
    busyRef.current = true
    setBusy(true)
    // A wallet sheet stays open with a spinner until it is told the outcome;
    // every failure path below has to close it.
    const fail = (message: string | null) => { setError(message); wallet?.paymentFailed({ reason: 'fail', ...(message ? { message } : {}) }) }
    try {
      // Stripe validates the card fields and shows its own inline messages.
      const { error: submitError } = await elements.submit()
      if (submitError) { fail(submitError.message ?? 'Please check your card details.'); return }
      // The intent is read back from Stripe before anything else happens to
      // it. An intent another tab canceled since this page cached it is
      // asked for once more instead of being confirmed and refused on every
      // tap (payableIntent, intent-session.ts).
      const { res, intent } = await payableIntent(createIntent, async (secret) => {
        const { paymentIntent } = await stripe.retrievePaymentIntent(secret)
        return paymentIntent ? { status: paymentIntent.status, amount: paymentIntent.amount } : null
      })
      if ('navigate' in res) { leaving.current = true; rememberPurchaseMatch(bookingIdIn(res.navigate), matchRef.current); await onPaid?.(); window.location.assign(res.navigate); return }
      if ('error' in res) { fail(res.shownOnPage ? null : res.error); return }
      // What Stripe will really charge, read from the intent rather than from
      // the page's arithmetic. An answer can carry no amountDue, and a gift
      // card is claimed server-side against a live balance, so the page's
      // figure can be stale. Elements must carry the intent's amount or the
      // confirm is refused.
      const due = intent?.amount ?? Math.round(res.amountDue * 100)
      if (due !== amountCents) {
        await elements.update({ amount: Math.max(50, due) })
        onAmountResolved?.(due / 100)
        // Never charge more than the page displayed. Less is fine (a gift
        // card covered more than the preview showed); more has to be seen
        // and accepted first.
        if (due > amountCents) {
          fail(`The total is now ${usd(due)}. Check it, then tap the button again.`)
          return
        }
      }
      // A wallet approves the total its sheet showed at the tap. Link opens in
      // its own window and leaves the page editable behind it, so the order
      // can grow after the guest approved a smaller amount there; the check
      // above then passes, because the page already shows the new total.
      // Never charge a wallet more than its sheet showed.
      const approved = wallet ? (walletAmount.current[wallet.expressPaymentType] ?? lastWalletAmount.current) : null
      if (approved !== null && due > approved) {
        fail(`The total is now ${usd(due)}. Check it, then tap the button again.`)
        return
      }
      // Kept before the confirm, not after it: a 3DS or bank redirect leaves
      // this page from inside confirmPayment. Synchronous and never throws.
      rememberPurchaseMatch(res.bookingId, matchRef.current)
      const result = await stripe.confirmPayment({
        elements,
        clientSecret: res.clientSecret,
        confirmParams: { return_url: window.location.origin + returnUrl },
        redirect: 'if_required',
      })
      if (result.error) {
        // A card decline or a field problem is shown by the Payment Element
        // itself, inline, next to the field, so repeating it here would put
        // the same sentence on screen twice. A wallet has no such field: its
        // sheet closes and the guest is left looking at the page, so that
        // message has to be shown here.
        const inline = !wallet && (result.error.type === 'card_error' || result.error.type === 'validation_error')
        fail(inline ? null : (result.error.message ?? 'Payment failed. Please try again.'))
        if (inline) elements.getElement('payment')?.focus?.()
        // Not paid: the details kept for the confirmation page go now. A
        // retry keeps them again just before its own confirm.
        forgetPurchaseMatch()
        return
      }
      // Paid. Stay locked: the button must not come back to life in the
      // moment between here and the confirmation page, or a second tap
      // could re-confirm a settled intent.
      leaving.current = true
      await onPaid?.()
      // Same landing as a 3DS return: the confirm page renders from the
      // booking row, keyed by the intent.
      const url = new URL(returnUrl, window.location.origin)
      if (result.paymentIntent?.id) {
        url.searchParams.set('payment_intent', result.paymentIntent.id)
        url.searchParams.set('redirect_status', result.paymentIntent.status ?? 'succeeded')
      }
      window.location.assign(url.toString())
    } catch (e) {
      fail(e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.')
      // Only when nothing went through: once leaving is set the payment did,
      // and its confirmation page still needs them.
      if (!leaving.current) forgetPurchaseMatch()
    } finally {
      if (!leaving.current) {
        busyRef.current = false
        setBusy(false)
      }
    }
  }, [stripe, elements, validate, createIntent, onPaid, onAmountResolved, amountCents, returnUrl, setBusy, matchRef])

  useEffect(() => { registerPay?.(() => pay()); return () => registerPay?.(null) }, [registerPay, pay])

  const onWalletClick = useCallback((event: StripeExpressCheckoutElementClickEvent) => {
    // The sheet opens only when our form is complete. Stripe needs one of
    // these two calls within a second of the tap; returning without either
    // leaves the button in a dead state until the page is reloaded. Nor does
    // it open while a payment is already running or done.
    if (!busyRef.current && !leaving.current && validate()) {
      walletAmount.current[event.expressPaymentType] = amountCents
      lastWalletAmount.current = amountCents
      event.resolve()
    } else event.reject()
  }, [validate, amountCents])

  const onWalletReady = useCallback((event: StripeExpressCheckoutElementReadyEvent) => {
    const methods = event.availablePaymentMethods
    setWalletReady(!!methods && Object.values(methods).some(Boolean))
  }, [])

  const shown = error ?? externalError ?? null

  return (
    <div>
      {/* Wallets first: one biometric confirmation instead of a card form. */}
      <div style={{ display: walletReady ? 'block' : 'none', marginBottom: 14 }}>
        <ExpressCheckoutElement
          onReady={onWalletReady}
          onClick={onWalletClick}
          onConfirm={(event) => { void pay(event) }}
          options={{
            buttonType: { applePay: 'book', googlePay: 'book' },
            buttonHeight: 48,
            layout: { maxColumns: 2, maxRows: 1, overflow: 'auto' },
            // Link is a button here, not a form: a returning Link customer
            // (or an AI agent paying from its user's Link wallet, such as
            // Meta's Muse) pays in one tap, and nobody else sees more than
            // the button. It stays out of the card form below.
            paymentMethods: { link: 'auto', paypal: 'never', amazonPay: 'never', klarna: 'never' },
          }}
        />
        <div aria-hidden style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '14px 0 2px', color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)', fontSize: 13 }}>
          <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
          or pay by card
          <span style={{ flex: 1, height: 1, background: 'var(--border)' }} />
        </div>
      </div>

      <div style={{ minHeight: cardReady ? undefined : 180, position: 'relative' }}>
        {!cardReady && !cardSlow && (
          <p aria-live="polite" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-dm-sans)', fontSize: 13, color: 'var(--text-tertiary)' }}>
            Loading secure card form…
          </p>
        )}
        {!cardReady && cardSlow && (
          <div role="alert" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: '0 8px', textAlign: 'center', fontFamily: 'var(--font-dm-sans)' }}>
            <p style={{ fontSize: 15, lineHeight: 1.5, color: 'var(--text-primary)' }}>
              The card form has not loaded. Check your connection, then reload the page.
            </p>
            <p style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
              Your trip stays as it is. You will type your details again.
            </p>
            <button type="button" className="btn-outline" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: '0 24px', fontSize: 15, fontWeight: 600 }}>
              Reload the page
            </button>
          </div>
        )}
        <PaymentElement
          onReady={() => setCardReady(true)}
          options={{
            layout: 'tabs',
            defaultValues: { billingDetails: { name: billing?.name || undefined, email: billing?.email || undefined, phone: billing?.phone || undefined } },
            business: { name: 'MAPL Tours Bahamas' },
            // Link is off in the card form because there it re-asks for the
            // email and phone the guest already gave and offers to create an
            // account, which is roughly 400px of the wrong conversation on a
            // first booking. It is offered as a button above instead.
            // Apple and Google Pay are off HERE because they are already
            // rendered above the card form by the Express Checkout Element;
            // leaving them on would show the same wallet twice.
            wallets: { link: 'never', applePay: 'never', googlePay: 'never' },
          }}
        />
      </div>

      {children}
      {shown && <ErrorBox message={shown} />}
      <PayButton label={payLabel} busy={busy} disabled={!stripe || !elements || !cardReady} onClick={() => { void pay() }} />
      {footer}
    </div>
  )
}
