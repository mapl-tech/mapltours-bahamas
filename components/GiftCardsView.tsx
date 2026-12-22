'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import dynamic from 'next/dynamic'
import Image from 'next/image'
import { Check, Loader2 } from 'lucide-react'
import { SITE_IMAGES, SITE_IMAGE_ALT, SITE_IMAGE_POSITION } from '@/lib/images'
import { GIFT_MIN, GIFT_MAX, GIFT_VALID_MONTHS } from '@/lib/gift-cards'
import { CONTACT_EMAIL, COUNTRY, COUNTRY_SHORT } from '@/lib/region'
import { getStripe } from '@/lib/stripe'
import Footer from './Footer'

// Stripe's SDK is ~80 KB gzipped; nobody browsing gift cards should pay for
// it until they've actually chosen an amount.
const StripePaymentPanel = dynamic(() => import('./checkout/StripePaymentPanel'), {
  ssr: false,
  loading: () => (
    <p style={{ fontSize: 14, color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)' }}>
      Loading secure payment…
    </p>
  ),
})

/**
 * The preset amounts. An amount must actually buy what its line says, or the card is a letdown: each line that names
 * a tour says which (`buys`: each tour's catalogue id and the party), and tests/unit/gift-card-presets.spec.ts holds
 * those tours' prices for that party (tourPrice) to the amount. No line names a ride fare: the fare card's rates are
 * samples until the partner confirms them.
 */
export const GIFT_PRESETS: { amount: number; label: string; tagline: string; desc: string; buys?: { tour: number; party: number }[] }[] = [
  { amount: 50, label: '$50', tagline: 'A head start', desc: 'Toward an airport ride or any tour' },
  { amount: 100, label: '$100', tagline: 'A good start', desc: 'Toward a private tour for the whole group' },
  { amount: 200, label: '$200', tagline: 'A morning out', desc: 'The Nassau sightseeing tour, for up to five', buys: [{ tour: 201, party: 5 }] },
  { amount: 300, label: '$300', tagline: 'A day out', desc: 'The flamingos and the Fish Fry, for up to seven', buys: [{ tour: 202, party: 7 }] },
  { amount: 500, label: '$500', tagline: 'Two days out', desc: 'The sightseeing tour and the flamingo tour, for five', buys: [{ tour: 201, party: 5 }, { tour: 202, party: 5 }] },
]
const presetAmounts = GIFT_PRESETS

export default function GiftCardsView() {
  const [selectedAmount, setSelectedAmount] = useState(100)
  const [customAmount, setCustomAmount] = useState('')
  const [isCustom, setIsCustom] = useState(false)
  const [recipientName, setRecipientName] = useState('')
  const [recipientEmail, setRecipientEmail] = useState('')
  const [senderName, setSenderName] = useState('')
  const [message, setMessage] = useState('')
  const [purchaserEmail, setPurchaserEmail] = useState('')

  // 'form' → 'pay' → 'done'. Nothing is created or sent until the card
  // clears; 'done' is only reached after Stripe confirms the payment.
  // 'returning' is the buyer coming back from Stripe (after 3DS or a bank
  // page), before we know how the payment ended.
  const [stage, setStage] = useState<'form' | 'pay' | 'returning' | 'done'>('form')
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The payment last tried, and whether one is on its way now. Its answer can be lost on a poor connection: before
  // another card is made, Stripe is asked how that one ended (see paidAlready).
  const tried = useRef<string | null>(null)
  const [paying, setPaying] = useState(false)

  // The purchased card, revealed after payment. This is the buyer's own copy
  // of the code — the safety net if the recipient address was mistyped.
  const [purchased, setPurchased] = useState<{
    code: string; amount: number; recipientEmail: string; expiresAt: string | null; delivered: boolean
  } | null>(null)
  const [revealing, setRevealing] = useState(false)

  // Balance check. A card can be spent across several bookings, so a holder
  // needs to see what is left without starting a checkout to find out.
  const [balanceCode, setBalanceCode] = useState('')
  const [balanceResult, setBalanceResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [balanceChecking, setBalanceChecking] = useState(false)

  async function checkBalance() {
    const code = balanceCode.trim()
    if (!code) return
    setBalanceChecking(true)
    setBalanceResult(null)
    try {
      const res = await fetch('/api/gifts/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      })
      const data = await res.json()
      setBalanceResult(
        data.valid
          ? { ok: true, text: `$${(data.balanceCents / 100).toFixed(2)} left on ${data.code}.` }
          : { ok: false, text: data.message ?? 'That code could not be checked.' },
      )
    } catch {
      setBalanceResult({ ok: false, text: 'Could not check that code. Please try again.' })
    } finally {
      setBalanceChecking(false)
    }
  }

  const reveal = useCallback(async (paymentIntentId: string) => {
    setRevealing(true)
    try {
      const res = await fetch('/api/gifts/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentIntentId }),
      })
      const data = await res.json()
      if (data.ready) {
        setPurchased({
          code: data.code, amount: data.amount, recipientEmail: data.recipientEmail,
          expiresAt: data.expiresAt ?? null, delivered: !!data.delivered,
        })
        setStage('done')
      } else if (data.status === 'processing') {
        // A bank payment that has not settled yet is not a failed one.
        setError('Your payment is still being confirmed. We will email the gift card as soon as it clears.')
      } else if (data.status && data.status !== 'succeeded') {
        setError('That payment did not go through, and nothing was charged.')
      } else if (typeof data.error === 'string') {
        // A refusal (another browser, or past the reveal window) says why and
        // where the code is, instead of leaving a blank page.
        setError(data.error)
      } else {
        setError('We could not load your gift card here. If you paid, the code is in the email we sent you.')
      }
    } catch {
      setError('We could not load your gift card. Check your email, or contact us with your payment reference.')
    } finally {
      setRevealing(false)
    }
  }, [])

  // Stripe sends the buyer back here after payment (and after any 3DS step),
  // which remounts this component with all its state gone. Without this the
  // confirmation — and the code — would be lost every single time.
  useEffect(() => {
    const pi = new URLSearchParams(window.location.search).get('payment_intent')
    if (pi) {
      // Scrub the payment identifiers from the address bar IMMEDIATELY, before
      // handing off to reveal(). Stripe puts both `payment_intent` and
      // `payment_intent_client_secret` in this return URL, and gtag's default
      // page_view ships the whole location to Google Analytics and Google Ads,
      // so leaving them there published a spendable gift card's payment
      // reference into third-party reports, browser history and any shared
      // link. The id we already read stays in memory for the reveal call.
      window.history.replaceState(null, '', '/gifts')
      // Its own screen, not the payment step: the page has just reloaded, so
      // the amount and recipient are gone, and "Pay $100" with an empty
      // recipient is what a buyer who had already paid was left looking at
      // whenever the code could not be shown (and while it was loading).
      setStage('returning')
      void reveal(pi)
      // The page has just reloaded at its top, a screen and a half above
      // this card on a phone: bring the buyer to what happened to their money.
      window.requestAnimationFrame(() => document.getElementById('gift-stage')?.scrollIntoView({ block: 'start' }))
    }
  }, [reveal])

  const finalAmount = isCustom ? (parseInt(customAmount) || 0) : selectedAmount
  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())
  const purchaserLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(purchaserEmail.trim())
  // The buyer's address is required, not optional: it carries the receipt that
  // repeats the code, which is the only recovery path if the recipient address
  // is wrong. Without it a typo makes the purchase unrecoverable.
  const canPurchase =
    finalAmount >= GIFT_MIN && finalAmount <= GIFT_MAX &&
    emailLooksValid && purchaserLooksValid && !creating

  /**
   * Did the payment already tried go through after all? (Dec 17 2026) A buyer whose phone lost Stripe's answer read "You
   * have not been charged", went back to change the details and bought a second card, and gift cards are not refunded.
   * Yes: land on the card they have, exactly as a payment that was heard does. 'unknown' when Stripe cannot be asked.
   */
  async function paidAlready(secret: string): Promise<boolean | 'unknown'> {
    try {
      const stripe = await getStripe()
      const pi = stripe ? (await stripe.retrievePaymentIntent(secret)).paymentIntent : null
      if (!pi) return 'unknown'
      if (pi.status !== 'succeeded' && pi.status !== 'processing') return false
      window.location.assign(`/gifts?payment_intent=${pi.id}&payment_intent_client_secret=${encodeURIComponent(secret)}&redirect_status=${pi.status}`)
      return true
    } catch {
      return 'unknown'
    }
  }

  async function startPurchase() {
    setError(null)
    setCreating(true)
    try {
      const paid = tried.current ? await paidAlready(tried.current) : false
      if (paid === 'unknown') { setError('We could not check your last payment just now. Please try again in a moment.'); return }
      if (paid) return
      const res = await fetch('/api/gifts/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: finalAmount,
          recipientName: recipientName.trim(),
          recipientEmail: recipientEmail.trim(),
          senderName: senderName.trim(),
          purchaserEmail: purchaserEmail.trim(),
          message: message.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.clientSecret) {
        setError(data.error ?? 'Could not start the purchase. Please try again.')
        return
      }
      setClientSecret(data.clientSecret)
      setStage('pay')
    } catch {
      setError('Could not reach the payment service. Please check your connection and try again.')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', paddingTop: 'var(--nav-h)' }}>

      {/* ── Hero ── */}
      <div style={{
        position: 'relative', height: 420, overflow: 'hidden',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Image
          src={SITE_IMAGES.gifts}
          alt={SITE_IMAGE_ALT.gifts}
          fill sizes="100vw"
          style={{ objectFit: 'cover', objectPosition: SITE_IMAGE_POSITION.gifts }}
          priority
        />
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(180deg, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0.6) 60%, rgba(0,0,0,0.8) 100%)',
        }} />

        <div style={{
          position: 'relative', zIndex: 1, textAlign: 'center',
          maxWidth: 640, padding: '0 24px',
        }}>
          {/* --gold-warm measures 2.91:1 against this hero's mid-tone
              photograph, under the 4.5 AA floor for 12px text. This lighter
              gold measures 4.59:1 on the same ground and keeps the hue. */}
          <p className="photo-eyebrow" style={{ marginBottom: 16 }}>
            Give {COUNTRY}
          </p>
          <h1 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
            fontSize: 'clamp(2.25rem, 5vw, 3.5rem)', color: 'white',
            lineHeight: 1.05, letterSpacing: '-0.035em',
            marginBottom: 16,
          }}>
            The gift of<br />unforgettable experiences
          </h1>
          <p style={{
            fontSize: 16, color: 'rgba(255,255,255,0.7)',
            fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
            maxWidth: 460, margin: '0 auto',
          }}>
            Spend it on anything we sell: a tour, a day out, an airport ride.
            Across as many bookings as it takes to use it up.
          </p>
        </div>
      </div>

      {/* ── Main content ── */}
      <div style={{ maxWidth: 1000, margin: '0 auto', padding: '0 24px', paddingBottom: 80 }}>

        {/* ── Gift Card Preview + Amount Selection ── */}
        <div style={{
          display: 'flex', gap: 48, alignItems: 'flex-start', flexWrap: 'wrap',
          marginTop: -60, position: 'relative', zIndex: 2,
        }}>

          {/* Left: Card preview */}
          {/* 260px, not 300: a 320px phone has 272 between this page's gutters, and the card ran 4px off its edge. */}
          <div style={{ flex: '1 1 340px', minWidth: 260 }}>
            <div style={{
              aspectRatio: '1.6',
              borderRadius: 'var(--r-xl)',
              overflow: 'hidden',
              position: 'relative',
              boxShadow: '0 20px 60px rgba(0,0,0,0.15), 0 4px 16px rgba(0,0,0,0.08)',
            }}>
              <Image
                src={SITE_IMAGES.giftCard}
                alt={SITE_IMAGE_ALT.giftCard}
                fill sizes="50vw"
                style={{ objectFit: 'cover' }}
              />
              <div style={{
                position: 'absolute', inset: 0,
                // The brand's dark, 0.65 where the small words sit: white on it with a white photo behind is 5.2:1.
                background: 'linear-gradient(160deg, rgba(2, 36, 44, 0.65) 0%, rgba(2, 36, 44, 0.8) 100%)',
              }} />

              {/* Card content */}
              <div style={{
                position: 'absolute', inset: 0,
                // 36px at the sides from 390px up; a 320px phone's smaller card keeps its words on their own lines.
                padding: 'clamp(22px, 8vw, 32px) clamp(22px, 9vw, 36px)',
                display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <p style={{
                      fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                      fontSize: 18, color: 'white', letterSpacing: '0.04em',
                    }}>
                      MAPL Tours
                    </p>
                    <p style={{
                      fontSize: 12, fontWeight: 700, color: '#FFFFFF',
                      fontFamily: 'var(--font-dm-sans)', letterSpacing: '0.12em',
                      textTransform: 'uppercase', whiteSpace: 'nowrap',
                    }}>
                      {COUNTRY_SHORT}
                    </p>
                  </div>
                  <p style={{
                    fontSize: 12, fontWeight: 600, color: '#FFFFFF',
                    fontFamily: 'var(--font-dm-sans)', letterSpacing: '0.08em',
                    textTransform: 'uppercase', whiteSpace: 'nowrap',
                  }}>
                    Gift Card
                  </p>
                </div>

                <div>
                  {recipientName && (
                    <p style={{
                      fontSize: 13, color: '#FFFFFF',
                      fontFamily: 'var(--font-dm-sans)', marginBottom: 6,
                    }}>
                      For {recipientName}
                    </p>
                  )}
                  <p style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                    fontSize: finalAmount > 0 ? 48 : 36, color: 'white',
                    letterSpacing: '-0.03em', lineHeight: 1,
                  }}>
                    {finalAmount > 0 ? `$${finalAmount.toLocaleString('en-US')}` : 'Your amount'}
                  </p>
                  {senderName && (
                    <p style={{
                      fontSize: 12, color: '#FFFFFF',
                      fontFamily: 'var(--font-dm-sans)', marginTop: 8,
                    }}>
                      From {senderName}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Message preview */}
            {message && (
              <div style={{
                marginTop: 16, padding: '16px 20px',
                borderRadius: 'var(--r-lg)',
                background: 'var(--bg-warm)',
                border: '1px solid var(--border)',
              }}>
                <p style={{
                  fontSize: 12, fontWeight: 600, color: 'var(--text-tertiary)',
                  fontFamily: 'var(--font-dm-sans)',
                  textTransform: 'uppercase', letterSpacing: '0.06em',
                  marginBottom: 8,
                }}>
                  Personal message
                </p>
                <p style={{
                  fontSize: 14, color: 'var(--text-secondary)',
                  fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
                  fontStyle: 'italic',
                }}>
                  &ldquo;{message}&rdquo;
                </p>
              </div>
            )}
          </div>

          {/* Right: Amount + Form */}
          <div id="gift-stage" style={{ flex: '1 1 340px', scrollMarginTop: 'calc(var(--nav-h, 56px) + 16px)' }}>

            {stage === 'form' ? (
              <>
                {/* Amount selection */}
                <div style={{
                  padding: '32px',
                  background: 'var(--card-bg)',
                  borderRadius: 'var(--r-xl)',
                  border: '1px solid var(--border)',
                  boxShadow: 'var(--shadow-lg)',
                  marginBottom: 20,
                }}>
                  <h2 style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                    fontSize: 20, color: 'var(--text-primary)',
                    letterSpacing: '-0.02em', marginBottom: 20,
                  }}>
                    Choose an amount
                  </h2>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                    {presetAmounts.map((p) => {
                      const active = !isCustom && selectedAmount === p.amount
                      return (
                        <button
                          key={p.amount}
                          onClick={() => { setSelectedAmount(p.amount); setIsCustom(false) }}
                          style={{
                            padding: '16px 12px', borderRadius: 'var(--r-md)',
                            border: active ? '2px solid var(--accent)' : '1px solid var(--border)',
                            background: active ? 'var(--surface)' : 'var(--card-bg)',
                            cursor: 'pointer', textAlign: 'left',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <p style={{
                            fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                            fontSize: 22, color: 'var(--text-primary)',
                            marginBottom: 2,
                          }}>
                            {p.label}
                          </p>
                          <p style={{
                            fontSize: 12, color: 'var(--text-tertiary)',
                            fontFamily: 'var(--font-dm-sans)',
                          }}>
                            {p.tagline}
                          </p>
                        </button>
                      )
                    })}

                    {/* Custom amount */}
                    <button
                      onClick={() => setIsCustom(true)}
                      style={{
                        padding: '16px 12px', borderRadius: 'var(--r-md)',
                        border: isCustom ? '2px solid var(--accent)' : '1px solid var(--border)',
                        background: isCustom ? 'var(--surface)' : 'var(--card-bg)',
                        cursor: 'pointer', textAlign: 'left',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {isCustom ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                          <span style={{ fontFamily: 'var(--font-dm-sans)', fontWeight: 800, fontSize: 22, color: 'var(--text-primary)' }}>$</span>
                          <input
                            type="number"
                            value={customAmount}
                            onChange={(e) => setCustomAmount(e.target.value)}
                            placeholder="0"
                            autoFocus
                            aria-label="Custom gift card amount in dollars"
                            min={GIFT_MIN}
                            max={GIFT_MAX}
                            style={{
                              width: '100%', border: 'none', background: 'transparent',
                              fontFamily: 'var(--font-dm-sans)', fontWeight: 800, fontSize: 22,
                              color: 'var(--text-primary)', outline: 'none',
                            }}
                          />
                        </div>
                      ) : (
                        <p style={{
                          fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                          fontSize: 22, color: 'var(--text-primary)', marginBottom: 2,
                        }}>
                          Custom
                        </p>
                      )}
                      <p style={{
                        fontSize: 12, color: 'var(--text-tertiary)',
                        fontFamily: 'var(--font-dm-sans)',
                      }}>
                        Any amount
                      </p>
                    </button>
                  </div>
                </div>

                {/* Personalize */}
                <div style={{
                  padding: '32px',
                  background: 'var(--card-bg)',
                  borderRadius: 'var(--r-xl)',
                  border: '1px solid var(--border)',
                  boxShadow: 'var(--shadow-sm)',
                }}>
                  <h3 style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                    fontSize: 17, color: 'var(--text-primary)',
                    marginBottom: 20,
                  }}>
                    Personalize
                  </h3>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {[
                      { label: 'Recipient name', value: recipientName, onChange: setRecipientName, placeholder: 'Their name', autoComplete: 'off' },
                      { label: 'Recipient email', value: recipientEmail, onChange: setRecipientEmail, placeholder: 'their@email.com', type: 'email', autoComplete: 'off' },
                      { label: 'Your name', value: senderName, onChange: setSenderName, placeholder: 'Your name', autoComplete: 'name' },
                      { label: 'Your email (for your copy of the code)', value: purchaserEmail, onChange: setPurchaserEmail, placeholder: 'you@email.com', type: 'email', autoComplete: 'email' },
                    ].map((f) => (
                      <div key={f.label}>
                        <label
                          htmlFor={`gift-${f.label.replace(/[^a-z]/gi, '').toLowerCase()}`}
                          style={{
                            display: 'block', fontSize: 12, fontWeight: 600,
                            color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)',
                            marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.04em',
                          }}
                        >
                          {f.label}
                        </label>
                        <input
                          id={`gift-${f.label.replace(/[^a-z]/gi, '').toLowerCase()}`}
                          type={f.type || 'text'}
                          aria-label={f.label}
                          value={f.value}
                          onChange={(e) => f.onChange(e.target.value)}
                          placeholder={f.placeholder}
                          autoComplete={f.autoComplete}
                          className="ph-read"
                          style={{
                            width: '100%', height: 44, borderRadius: 'var(--r-sm)',
                            border: '1px solid var(--border-strong)', padding: '0 14px',
                            fontSize: 14, fontFamily: 'var(--font-dm-sans)',
                            color: 'var(--text-primary)', background: 'var(--bg)',
                            outline: 'none', boxSizing: 'border-box',
                          }}
                        />
                      </div>
                    ))}

                    <div>
                      <label
                        htmlFor="gift-message"
                        style={{
                          display: 'block', fontSize: 12, fontWeight: 600,
                          color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)',
                          marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.04em',
                        }}
                      >
                        Personal message
                      </label>
                      <textarea
                        id="gift-message"
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder={`Wishing you an amazing time in ${COUNTRY}...`}
                        className="ph-read"
                        rows={3}
                        style={{
                          width: '100%', borderRadius: 'var(--r-sm)',
                          border: '1px solid var(--border-strong)', padding: '12px 14px',
                          fontSize: 14, fontFamily: 'var(--font-dm-sans)',
                          color: 'var(--text-primary)', background: 'var(--bg)',
                          outline: 'none', resize: 'vertical', boxSizing: 'border-box',
                        }}
                      />
                    </div>
                  </div>

                  {error && (
                    <p style={{
                      fontSize: 13, color: '#c00', fontFamily: 'var(--font-dm-sans)',
                      marginTop: 18, lineHeight: 1.5,
                    }}>
                      {error}
                    </p>
                  )}

                  <button
                    onClick={startPurchase}
                    disabled={!canPurchase}
                    className={canPurchase || creating ? 'btn-primary' : 'btn-primary is-off'}
                    style={{
                      width: '100%', height: 48, marginTop: 24,
                      fontSize: 15, fontWeight: 700,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                      cursor: canPurchase ? 'pointer' : creating ? 'progress' : 'not-allowed',
                    }}
                  >
                    {creating && <Loader2 size={16} className="spin" />}
                    {creating ? 'Preparing checkout…' : `Continue to payment · $${finalAmount}`}
                  </button>

                  <p style={{
                    fontSize: 12, color: 'var(--text-tertiary)',
                    fontFamily: 'var(--font-dm-sans)', textAlign: 'center',
                    marginTop: 12, lineHeight: 1.5,
                  }}>
                    Emailed to {recipientEmail.trim() || 'your recipient'} as soon as payment
                    clears. Between ${GIFT_MIN.toLocaleString('en-US')} and ${GIFT_MAX.toLocaleString('en-US')}. Valid for {GIFT_VALID_MONTHS} months.
                    Gift card purchases are non-refundable.
                  </p>
                </div>
              </>
            ) : stage === 'returning' ? (
              /* ── Back from the payment page: checking, or saying what happened ── */
              <div style={{
                padding: '32px',
                background: 'var(--card-bg)',
                borderRadius: 'var(--r-xl)',
                border: '1px solid var(--border)',
                boxShadow: 'var(--shadow-lg)',
              }}>
                {revealing || !error ? (
                  <p role="status" style={{ fontSize: 15, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6 }}>
                    Checking your payment&hellip;
                  </p>
                ) : (
                  <>
                    <h2 style={{
                      fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                      fontSize: 20, color: 'var(--text-primary)',
                      letterSpacing: '-0.02em', marginBottom: 8,
                    }}>
                      About your gift card
                    </h2>
                    <p role="alert" style={{ fontSize: 15, color: 'var(--text-primary)', fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6 }}>
                      {error}
                    </p>
                    <p style={{ fontSize: 14, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6, marginTop: 8 }}>
                      Not sure what happened? Write to{' '}
                      <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: 'var(--text-primary)', fontWeight: 600, textDecoration: 'underline' }}>{CONTACT_EMAIL}</a>{' '}
                      and a person replies within 24 hours.
                    </p>
                    <button
                      onClick={() => { setStage('form'); setError(null) }}
                      className="btn-outline"
                      style={{ marginTop: 20, height: 44, padding: '0 24px', fontSize: 14, fontWeight: 600, borderRadius: 'var(--r-sm)' }}
                    >
                      Back to gift cards
                    </button>
                  </>
                )}
              </div>
            ) : stage === 'pay' ? (
              /* ── Payment ── */
              <div style={{
                padding: '32px',
                background: 'var(--card-bg)',
                borderRadius: 'var(--r-xl)',
                border: '1px solid var(--border)',
                boxShadow: 'var(--shadow-lg)',
              }}>
                <h2 style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                  fontSize: 20, color: 'var(--text-primary)',
                  letterSpacing: '-0.02em', marginBottom: 6,
                }}>
                  Pay ${finalAmount}
                </h2>
                <p style={{
                  fontSize: 13.5, color: 'var(--text-secondary)',
                  fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
                  marginBottom: 22,
                }}>
                  The card goes to <strong style={{ color: 'var(--text-primary)' }}>{recipientEmail.trim()}</strong>{' '}
                  once this payment clears.
                </p>

                {clientSecret && (
                  <StripePaymentPanel
                    clientSecret={clientSecret}
                    returnUrl="/gifts"
                    onPaymentSuccess={() => setStage('done')}
                    onProcessingChange={(busy) => { setPaying(busy); if (busy) tried.current = clientSecret }}
                  />
                )}

                <button
                  // Never while a payment is on its way: leaving now would drop its answer.
                  disabled={paying}
                  onClick={() => { setStage('form'); setClientSecret(null) }}
                  style={{
                    marginTop: 8, minHeight: 44, background: 'none', border: 'none',
                    fontSize: 14, color: 'var(--text-secondary)',
                    fontFamily: 'var(--font-dm-sans)', cursor: paying ? 'default' : 'pointer',
                    textDecoration: 'underline', padding: '0 4px', opacity: paying ? 0.5 : 1,
                  }}
                >
                  Change the amount or details
                </button>
              </div>
            ) : (
              /* ── Paid ── */
              <div style={{
                padding: '48px 32px', textAlign: 'center',
                background: 'var(--card-bg)',
                borderRadius: 'var(--r-xl)',
                border: '1px solid var(--border)',
                boxShadow: 'var(--shadow-lg)',
              }}>
                <div style={{
                  width: 56, height: 56, borderRadius: '50%',
                  background: 'var(--emerald-dim)',
                  border: '1px solid var(--emerald)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  margin: '0 auto 16px',
                }}>
                  <Check size={26} color="var(--emerald)" />
                </div>
                <h2 style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                  fontSize: 24, color: 'var(--text-primary)',
                  marginBottom: 8,
                }}>
                  Payment received
                </h2>

                {purchased ? (
                  <>
                    <p style={{
                      fontSize: 14, color: 'var(--text-secondary)',
                      fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
                      marginBottom: 20,
                    }}>
                      {purchased.delivered
                        ? <>We&rsquo;ve emailed the ${purchased.amount} card to <strong style={{ color: 'var(--text-primary)' }}>{purchased.recipientEmail}</strong>.</>
                        : <>We&rsquo;re emailing the ${purchased.amount} card to <strong style={{ color: 'var(--text-primary)' }}>{purchased.recipientEmail}</strong> now.</>}
                      {' '}Here is the code as well. Write it down.
                    </p>

                    {/* The code, shown on screen. If the recipient address was
                        mistyped, this is the buyer's only recovery path. */}
                    <div style={{
                      padding: '18px 16px', marginBottom: 18,
                      borderRadius: 'var(--r-md)',
                      background: 'var(--surface)',
                      border: '1px dashed var(--accent)',
                    }}>
                      <p style={{
                        fontSize: 11, fontWeight: 700, letterSpacing: '0.14em',
                        textTransform: 'uppercase', color: 'var(--text-tertiary)',
                        fontFamily: 'var(--font-dm-sans)', marginBottom: 8,
                      }}>
                        Gift card code
                      </p>
                      <p style={{
                        fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                        fontSize: 24, letterSpacing: '0.10em',
                        color: 'var(--text-primary)', wordBreak: 'break-all',
                      }}>
                        {purchased.code}
                      </p>
                    </div>

                    <button
                      onClick={() => { void navigator.clipboard?.writeText(purchased.code) }}
                      className="btn-outline"
                      style={{
                        height: 38, padding: '0 20px', fontSize: 13, fontWeight: 600,
                        borderRadius: 'var(--r-sm)', marginBottom: 18,
                      }}
                    >
                      Copy code
                    </button>

                    <p style={{
                      fontSize: 12.5, color: 'var(--text-tertiary)',
                      fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
                      marginBottom: 20,
                    }}>
                      A copy is on its way to {purchaserEmail.trim() || 'your email'} too. If the
                      recipient&rsquo;s address above is wrong, reply to that email with this code
                      and we&rsquo;ll send it on. Nothing is lost.
                    </p>
                  </>
                ) : revealing ? (
                  <p style={{
                    fontSize: 14, color: 'var(--text-secondary)',
                    fontFamily: 'var(--font-dm-sans)', marginBottom: 20,
                  }}>
                    Loading your gift card code&hellip;
                  </p>
                ) : (
                  <p style={{
                    fontSize: 14, color: 'var(--text-secondary)',
                    fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
                    marginBottom: 20,
                  }}>
                    Your gift card is on its way by email. If it doesn&rsquo;t arrive within a few
                    minutes, contact us and we&rsquo;ll resend it.
                  </p>
                )}

                <button
                  onClick={() => {
                    // Drop the payment_intent so a refresh doesn't drag the
                    // buyer back into the confirmation they just left.
                    window.history.replaceState(null, '', '/gifts')
                    setStage('form')
                    setClientSecret(null)
                    setPurchased(null)
                    setRecipientName('')
                    setRecipientEmail('')
                    setSenderName('')
                    setMessage('')
                    setError(null)
                  }}
                  className="btn-outline"
                  style={{
                    height: 42, padding: '0 28px',
                    fontSize: 14, fontWeight: 600,
                    borderRadius: 'var(--r-sm)',
                  }}
                >
                  Send another
                </button>
              </div>
            )}
          </div>
        </div>

        {/* ── Check a balance ── */}
        <div style={{
          marginTop: 64, padding: '28px 32px',
          background: 'var(--card-bg)', borderRadius: 'var(--r-xl)',
          border: '1px solid var(--border)', maxWidth: 520,
        }}>
          <h3 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontSize: 17, color: 'var(--text-primary)', marginBottom: 6,
          }}>
            Already have a card?
          </h3>
          <p style={{
            fontSize: 13.5, color: 'var(--text-secondary)',
            fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6, marginBottom: 16,
          }}>
            Check what&rsquo;s left on it. A card can be spent across as many bookings
            as it takes to use up.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <label htmlFor="gift-balance-code" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
              Gift card code
            </label>
            <input
              id="gift-balance-code"
              value={balanceCode}
              onChange={(e) => { setBalanceCode(e.target.value); setBalanceResult(null) }}
              placeholder="MAPL-XXXX-XXXX"
              className="ph-read"
              style={{
                flex: 1, minWidth: 0, height: 44, borderRadius: 'var(--r-sm)',
                // 12px, not 14px: phones force inputs to 16px, where the
                // "MAPL-XXXX-XXXX" placeholder is 135px and the old 125px text
                // box clipped it to "MAPL-XXXX-XXX" on a 360px screen.
                border: '1px solid var(--border-strong)', padding: '0 12px',
                fontSize: 14, fontFamily: 'var(--font-dm-sans)',
                color: 'var(--text-primary)', background: 'var(--bg)',
                outline: 'none', boxSizing: 'border-box', textTransform: 'uppercase',
              }}
            />
            <button
              onClick={checkBalance}
              disabled={balanceChecking || balanceCode.trim().length < 4}
              className="btn-outline"
              style={{
                height: 44, padding: '0 14px', fontSize: 14, fontWeight: 600,
                borderRadius: 'var(--r-sm)', whiteSpace: 'nowrap',
                opacity: balanceChecking || balanceCode.trim().length < 4 ? 0.64 : 1,
              }}
            >
              {balanceChecking ? 'Checking…' : 'Check'}
            </button>
          </div>
          {balanceResult && (
            <p style={{
              marginTop: 12, fontSize: 14, fontWeight: 600,
              fontFamily: 'var(--font-dm-sans)',
              color: balanceResult.ok ? 'var(--emerald, #00A550)' : '#c00',
            }}>
              {balanceResult.text}
            </p>
          )}
        </div>

        {/* ── How It Works ── */}
        <div style={{ marginTop: 80 }}>
          <h2 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
            fontSize: 24, color: 'var(--text-primary)',
            letterSpacing: '-0.02em', textAlign: 'center',
            marginBottom: 40,
          }}>
            How it works
          </h2>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 24 }}>
            {[
              { step: '01', title: 'Choose & personalize', desc: 'Select an amount, add a personal message, and enter the recipient\'s email.' },
              { step: '02', title: 'It lands in their inbox', desc: 'As soon as your payment clears, they get the card and its redemption code by email. You get a receipt with the same code.' },
              { step: '03', title: 'They spend it at checkout', desc: 'They enter the code at checkout and the value comes off the total. Any balance left over stays on the card for next time.' },
            ].map((item) => (
              <div key={item.step} style={{ textAlign: 'center' }}>
                <p style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                  fontSize: 40, color: 'var(--gold-text)',
                  marginBottom: 12, letterSpacing: '-0.03em',
                }}>
                  {item.step}
                </p>
                <h3 style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                  fontSize: 17, color: 'var(--text-primary)',
                  marginBottom: 8,
                }}>
                  {item.title}
                </h3>
                <p style={{
                  fontSize: 14, color: 'var(--text-tertiary)',
                  fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
                }}>
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* ── Bottom CTA ── */}
        <div style={{
          marginTop: 64, padding: '48px clamp(16px, 5vw, 40px)',
          borderRadius: 'var(--r-xl)',
          background: 'var(--accent)', textAlign: 'center',
        }}>
          <h2 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
            fontSize: 24, color: 'white',
            letterSpacing: '-0.02em', marginBottom: 8,
          }}>
            Questions about gift cards?
          </h2>
          <p style={{
            fontSize: 15, color: 'rgba(255,255,255,0.7)',
            fontFamily: 'var(--font-dm-sans)', marginBottom: 24,
          }}>
            Need a different amount, or several cards at once? Email {CONTACT_EMAIL} and we will sort it out.
          </p>
          <a href={`mailto:${CONTACT_EMAIL}`} style={{
            display: 'inline-flex', alignItems: 'center',
            height: 44, padding: '0 clamp(14px, 4.5vw, 28px)',
            borderRadius: 9999, background: 'white', color: 'var(--accent)',
            fontSize: 'clamp(13px, 4vw, 14px)', fontWeight: 700, fontFamily: 'var(--font-dm-sans)',
            textDecoration: 'none',
          }}>
            {/* The address alone: "Contact" before it broke the pill onto two lines on a phone. */}
            {CONTACT_EMAIL}
          </a>
        </div>
      </div>

      <Footer />
    </div>
  )
}
