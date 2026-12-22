'use client'
import { airportLabel } from '@/lib/airports'
import { getDestination } from '@/lib/airport-transfers'
import { wallIso } from '@/lib/local-time'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Car, Plane, PlaneLanding, PlaneTakeoff, Users } from 'lucide-react'
import { useTransfersCart, type TransferCartItem } from '@/lib/transfers-cart'
import { INCLUDED_PASSENGERS, MAX_TRANSFER_PASSENGERS, ROUND_TRIP_DISCOUNT, driverCost, endWord, extraGuestWords, getTransferPrice, pickupLeadMinFor } from '@/lib/airport-transfers'
import { TIME_LABEL } from '@/lib/region'
import { leadTimeCutoff, leadHoursText } from '@/lib/booking-window'
import { getStoredAttribution } from '@/lib/attribution'
import { trackBeginCheckout, trackCheckoutStep, trackCheckoutMissing, type CheckoutStep } from '@/lib/analytics'
import { couponDiscountCents } from '@/lib/coupons'
import { normalizeGiftCode } from '@/lib/gift-cards'
import CodeField from '@/components/checkout/one-page/CodeField'
import { useI18n } from '@/lib/i18n'
import {
  validateTransferForm, orderKey, readCheckoutAnswer, PAYMENT_SERVICE_UNREACHABLE, legsFor, pickupFromFlight, flightFromPickup, rederivedPickup, formatWallClock, LEG_TIME_RE, DATETIME_VALUE_FORMAT, incompleteDateMessage, attentionLine, messageOnLeave, reconcileShown, shiftWallClock, withDepartureFlight, flightLacksAirline, AIRLINE_HINT, type FieldErrors,
} from '@/lib/checkout-form'
import LegalModal from '@/components/checkout/LegalModal'
import DeferredPaymentPanel, { type IntentResult } from '@/components/checkout/one-page/DeferredPaymentPanel'
import { createIntentSession, type PostOutcome, type SendOptions } from '@/components/checkout/one-page/intent-session'
import PaidAlready from '@/components/checkout/one-page/PaidAlready'
import { useAuth } from '@/lib/supabase/auth-context'
import { withAccountDetails } from '@/lib/account-details'
import { useFreshAfterPaying } from '@/components/checkout/one-page/useFreshAfterPaying'
import { awaitPayment, awaitedPayment, paymentHeard, unheardOrders } from '@/lib/unsettled-payment'
import AskFirst from '@/components/AskFirst'
import { Card, SectionTitle, TextField, Stepper, Reassurance, LinkButton, focusFirstError } from '@/components/checkout/one-page/fields'
import { useHydrated } from '@/components/checkout/one-page/useHydrated'
import { RouteText } from '@/components/ui/Arrow'
import { FIND_PLACE_HREF, PLACE_STALE_MESSAGE, pricedAsLine } from '@/lib/unlisted-place'

/**
 * The airport-transfer checkout, on one page.
 *
 * Same shape as the tour checkout: the ride (route, passengers, trip type,
 * flights), the guest's details, payment. The card form is on the page from
 * the start; the pending booking and PaymentIntent come from the same
 * /api/transfers/checkout call the two-step flow used, created quietly once
 * the details are complete or on the Pay tap.
 *
 * The departure leg asks for the time the flight home DEPARTS and derives
 * the hotel pickup from it (the standard lead in lib/booking-window), so a
 * guest never has to compute their own pickup time. The derived pickup is
 * shown, and can be adjusted, but the default is right for almost everyone.
 */

const FONT = 'var(--font-dm-sans)'
const FIELD_ORDER = ['arrivalAt', 'arrivalFlight', 'departureAt', 'departureFlight', 'firstName', 'lastName', 'email', 'phone']
/** The visible label of each field, for the line announced when Pay finds problems. */
const FIELD_LABELS: Record<string, string> = {
  arrivalAt: 'Flight lands', arrivalFlight: 'Arrival flight', departureAt: 'Flight departs', departureFlight: 'Departure flight',
  firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Phone',
}
const AUTO_SAVE_DELAY_MS = 2500

/** What makes two requests the same priced order: the ride, the claimed total and the codes. */
function pricingKeyOf(p: Record<string, unknown>): string {
  return orderKey({ items: p.items, amount: p.amount, gift: p.giftCode ?? '', coupon: p.couponCode ?? '' })
}

type Form = { firstName: string; lastName: string; email: string; phone: string; specialRequests: string }
const EMPTY_FORM: Form = { firstName: '', lastName: '', email: '', phone: '', specialRequests: '' }

export default function OnePageTransfersCheckout() {
  const hydrated = useHydrated(useTransfersCart)
  const { items, updateItem, reviseItem, removeItem, subtotal, fee, grandTotal } = useTransfersCart()
  const { formatUsd } = useI18n()
  const item: TransferCartItem | undefined = items[0]
  // How long before the flight home we suggest the pickup: 3½ hours, or more
  // from places farther from the airport (lib/airport-transfers).
  const leadMin = pickupLeadMinFor(item?.destinationId)

  const [form, setForm] = useState<Form>(EMPTY_FORM)
  // A signed-in guest's own email and name, once, into fields still empty (lib/account-details).
  const { user } = useAuth()
  const accountRead = useRef(false)
  useEffect(() => {
    if (!user || accountRead.current) return
    accountRead.current = true
    setForm((f) => withAccountDetails(f, user))
  }, [user])
  const [errors, setErrors] = useState<FieldErrors>({})
  const [announcement, setAnnouncement] = useState('')
  const [legal, setLegal] = useState<'terms' | 'cancellation' | null>(null)
  const [adjustPickup, setAdjustPickup] = useState(false)
  // The flight field being typed in. A number with no airline ("1462") gets
  // the airline hint once the guest moves on, never mid-word; it is advice,
  // never an error, and Pay is never held for it (flightLacksAirline).
  const [flightFocus, setFlightFocus] = useState<'arrivalFlight' | 'departureFlight' | null>(null)
  const airlineNudge = (k: 'arrivalFlight' | 'departureFlight', v: string | undefined) => flightFocus !== k && flightLacksAirline(v)
  const [serverError, setServerError] = useState<string | null>(null)

  // Earliest bookable pickup as a datetime-local value, on Nassau's
  // clock (lib/local-time), computed after mount so SSR and the first client
  // render agree. The server re-checks regardless.
  const [minDateTime, setMinDateTime] = useState('')
  useEffect(() => {
    setMinDateTime(wallIso(leadTimeCutoff(new Date()).getTime()).slice(0, 16))
  }, [])

  // The flight home's departure time as the field shows it. The cart stores
  // the pickup (what dispatch reads) and, once somebody states it, the flight
  // time too (departureFlightAt). Seeded from that stated time, else worked
  // back from an existing pickup so a cart filled elsewhere (a browser agent,
  // a booking link) shows the flight time it implies; a worked-back time is
  // only shown, never sent as the guest's.
  const [flightAt, setFlightAt] = useState<string>('')
  const seeded = useRef(false)
  useEffect(() => {
    if (seeded.current || !item) return
    seeded.current = true
    // A pickup still at the old 3½-hour suggestion moves to this hotel's
    // lead. Nobody chose it: it came from a cart or a booking link made under
    // the old rule.
    const moved = rederivedPickup(item, leadMin)
    if (moved) updateItem(item.id, { departureAt: moved })
    const pickup = moved ?? item.departureAt
    if (pickup && LEG_TIME_RE.test(pickup)) {
      setFlightAt(item.departureFlightAt && LEG_TIME_RE.test(item.departureFlightAt) ? item.departureFlightAt : flightFromPickup(pickup, leadMin))
    }
  }, [item, leadMin, updateItem])

  // ── One code field: a coupon (checked first) or a gift card. Both are
  //    checked here and applied for real only server-side. ──
  const [codeInput, setCodeInput] = useState('')
  const [giftCard, setGiftCard] = useState<{ code: string; balanceCents: number } | null>(null)
  const [coupon, setCoupon] = useState<{ code: string; kind: 'percent' | 'fixed'; value: number } | null>(null)
  const [codeChecking, setCodeChecking] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)

  const total = grandTotal()
  // The coupon comes off the all-in fare, in the same integer cents the
  // server computes (lib/coupons), capped at MAPL's margin so the driver's
  // rate is never touched; then the gift card is drawn against the rest.
  // The cart's fee() is 0 under all-in pricing (the margin is inside the
  // fare), so the margin comes from the same rate table the server prices
  // with: the fare minus the driver's cost for this exact ride.
  const marginCents = useMemo(() => {
    if (!item) return 0
    const fare = getTransferPrice(item.destinationId, item.tripType, item.passengers)
    const cost = driverCost(item.destinationId, item.tripType, item.passengers)
    return fare != null && cost != null ? Math.max(0, Math.round((fare - cost) * 100)) : 0
  }, [item])
  const couponPreviewLocal = coupon ? Math.min(couponDiscountCents(coupon.kind, coupon.value, Math.round(total * 100)), marginCents) / 100 : 0
  const [serverCoupon, setServerCoupon] = useState<number | null>(null)
  const couponPreview = serverCoupon ?? couponPreviewLocal
  const afterCoupon = Math.max(0, total - couponPreview)
  const giftPreviewLocal = giftCard ? Math.min(giftCard.balanceCents / 100, afterCoupon) : 0
  const [serverGift, setServerGift] = useState<number | null>(null)
  const [serverDue, setServerDue] = useState<number | null>(null)
  const giftPreview = serverGift ?? giftPreviewLocal
  const finalTotal = serverDue ?? Math.max(0, afterCoupon - giftPreview)
  const amountCents = Math.round(finalTotal * 100)

  const tripType = item?.tripType ?? 'round_trip'
  const fromAirport = item?.fromAirport ?? true
  const { hasArrivalLeg, hasDepartureLeg } = legsFor(tripType, fromAirport)

  const clearError = (k: string) => { if (errors[k]) setErrors((e) => { const n = { ...e }; delete n[k]; return n }) }
  const setField = (k: keyof Form) => (v: string) => { setForm((f) => ({ ...f, [k]: v })); clearError(k) }
  const setLeg = (patch: Partial<TransferCartItem>, key: string) => { if (item) updateItem(item.id, patch); clearError(key) }
  const setFlight = (v: string) => {
    setFlightAt(v)
    setAdjustPickup(false)
    // The pickup follows the flight, and the flight time the guest typed is kept for the booking's record.
    const typed = !!v && LEG_TIME_RE.test(v)
    if (item) updateItem(item.id, { departureAt: typed ? pickupFromFlight(v, leadMin) : '', departureFlightAt: typed ? v : undefined, pickupChosen: undefined })
    clearError('departureAt')
  }

  // Only the legs this ride has are sent. A one-way that used to be a round
  // trip can still carry the other leg's fields in the cart; the server
  // refuses stray legs, and rightly.
  const legs = useMemo(() => ({
    tripType,
    fromAirport,
    arrivalAt: hasArrivalLeg ? item?.arrivalAt || undefined : undefined,
    arrivalFlight: hasArrivalLeg ? item?.arrivalFlight?.trim() || undefined : undefined,
    departureAt: hasDepartureLeg ? item?.departureAt || undefined : undefined,
    departureFlight: hasDepartureLeg ? item?.departureFlight?.trim() || undefined : undefined,
  }), [tripType, fromAirport, hasArrivalLeg, hasDepartureLeg, item?.arrivalAt, item?.arrivalFlight, item?.departureAt, item?.departureFlight])

  // The rules as they stand right now: the message a field gets when the
  // guest leaves it (a flight home before the arrival used to stay silent
  // until Pay, while the page offered a pickup for it), and the test that
  // clears a message once it is fixed. Same function Pay runs.
  const liveErrors = useMemo(() => validateTransferForm({ contact: form, legs, minDateTime }), [form, legs, minDateTime])
  useEffect(() => { setErrors((shown) => reconcileShown(shown, liveErrors)) }, [liveErrors])
  const leave = (k: string, v: string | undefined) => {
    const m = messageOnLeave(liveErrors, k, v)
    if (m) setErrors((e) => (e[k] === m ? e : { ...e, [k]: m }))
  }

  // Where a guest stops on this page (lib/analytics trackCheckoutStep): each
  // step once per page load, and each field a refused Pay names once.
  // times_ready against flights_ready says how many guests stop at the
  // flight numbers.
  const stepsSent = useRef<Set<CheckoutStep>>(new Set())
  const step = useCallback((s: CheckoutStep) => {
    if (stepsSent.current.has(s)) return
    stepsSent.current.add(s)
    trackCheckoutStep('ride', s)
  }, [])
  const missingSent = useRef<Set<string>>(new Set())
  const blocked = useCallback((fields: string[]) => {
    step('pay_blocked')
    const fresh = fields.filter((f) => !missingSent.current.has(f))
    fresh.forEach((f) => missingSent.current.add(f))
    if (fresh.length) trackCheckoutMissing('ride', fresh)
  }, [step])
  const timesReady = !!minDateTime && !liveErrors.arrivalAt && !liveErrors.departureAt
  const flightsReady = !liveErrors.arrivalFlight && !liveErrors.departureFlight
  const contactReady = !liveErrors.firstName && !liveErrors.lastName && !liveErrors.email && !liveErrors.phone
  useEffect(() => {
    if (!hydrated || !item) return
    step('view')
    if (timesReady) step('times_ready')
    if (flightsReady) step('flights_ready')
    if (contactReady) step('contact_ready')
  }, [hydrated, item, timesReady, flightsReady, contactReady, step])

  const body = useMemo(() => ({
    amount: total,
    // A place not on the rate card travels as its signature alone; the server
    // reads the place from it and prices the hotel (lib/unlisted-place-server).
    // Part of the order on purpose: another place is another ride.
    items: item ? [{ destinationId: item.destinationId, passengers: item.passengers, ...legs, ...(item.place ? { place: { token: item.place.token } } : {}) }] : [],
    customer: {
      email: form.email.trim(),
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      phone: form.phone.trim(),
      specialRequests: form.specialRequests.trim() || undefined,
    },
    breakdown: { subtotal: subtotal(), fee: fee() },
    giftCode: giftCard?.code,
    couponCode: coupon?.code,
  }), [total, item, legs, form, subtotal, fee, giftCard, coupon])

  // What this page has been issued so far: the intent to reuse, the request
  // on the wire, and the booking a POST for a changed ride must supersede
  // (see components/checkout/one-page/intent-session.ts).
  const [session] = useState(() => createIntentSession<IntentResult>(awaitedPayment('transfer'), { unheard: unheardOrders('transfer') }))
  // The confirmation of a payment this tab never heard about, once the server says it went through.
  const [paidUrl, setPaidUrl] = useState<string | null>(null)
  const pricingKey = pricingKeyOf(body)
  useEffect(() => { setServerGift(null); setServerCoupon(null); setServerDue(null); setServerError(null) }, [pricingKey])
  // The order on the page right now, readable from a request still on the wire.
  const livePricingKey = useRef(pricingKey)
  useEffect(() => { livePricingKey.current = pricingKey }, [pricingKey])

  // `departureFlightAt` rides in the body only, beside the ride, never in
  // `payload`: the session keyed this order without it, and pricingKeyOf
  // below must read the same order the page holds.
  const runIntent = useCallback(async (payload: Record<string, unknown>, departureFlightAt?: string): Promise<PostOutcome<IntentResult>> => {
    let data: unknown
    try {
      const res = await fetch('/api/transfers/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...withDepartureFlight(payload, departureFlightAt), attribution: getStoredAttribution() }),
      })
      data = await res.json()
    } catch {
      return { result: { error: PAYMENT_SERVICE_UNREACHABLE }, bookingId: null, reusable: false, lost: true }
    }
    // Same tested reading of the answer as the tour page (readCheckoutAnswer).
    // Rides carry no reward, so there is no reward box to untick.
    const answer = readCheckoutAnswer(data, { confirmPath: '/transfers/confirm', shownCents: amountCents, shownTotal: finalTotal, rewardOnPage: false })
    // Only an answer for the order still on the page changes the page (see
    // the tour page): a quiet save still on the wire when a code is applied
    // used to write the old order's figures over the new one.
    if (pricingKeyOf(payload) === livePricingKey.current) {
    if (answer.dropGift) setGiftCard(null)
    if (answer.dropCoupon) setCoupon(null)
    if (answer.codeError) setCodeError(answer.codeError)
    if (answer.giftAmount != null) setServerGift(answer.giftAmount)
    if (answer.couponDiscount != null) setServerCoupon(answer.couponDiscount)
    if (answer.giftShortfall) setServerError('Your gift card no longer covers the whole amount. The card form below is ready for the rest.')
    if (answer.amountDue != null) setServerDue(answer.amountDue)
    }
    const result = answer.result
    if ('clientSecret' in result && item) {
      trackBeginCheckout({
        key: result.bookingId,
        value: result.amountDue,
        currency: 'USD',
        items: [{ id: item.destinationId, name: `Airport transfer, ${item.destinationName}`, category: item.tripType === 'round_trip' ? 'transfer round trip' : 'transfer one way', price: item.priceUsd, quantity: 1 }],
      })
    }
    return answer
  }, [item, finalTotal, amountCents])

  // The flight home as the guest gave it, sent beside the ride for the
  // booking's record (lib/ride-times). Bound here to the order this call
  // sends, and outside the order the session keys on: it cannot change which
  // intent is reused or what a POST supersedes. A flight changed without
  // moving the pickup sends no new POST, so the record keeps the time sent
  // with the last one (tests/unit/one-page-supersede.spec.ts).
  const departureFlightNote = hasDepartureLeg && item?.departureAt && item.departureFlightAt && LEG_TIME_RE.test(item.departureFlightAt) ? item.departureFlightAt : undefined

  /**
   * One request per distinct order, shared by whoever asks first, one POST
   * at a time, each naming the booking it replaces (intent-session.ts): a
   * ride changed after the quiet save (a code, passengers, times) cancels
   * the earlier pending row and its intent instead of stranding them.
   */
  const createIntent = useCallback((opts?: SendOptions): Promise<IntentResult> => session.send(body, (p) => runIntent(p, departureFlightNote), opts), [session, body, runIntent, departureFlightNote])

  // Once per page load, and never once Pay has sent its own request.
  const autoSaved = useRef(false)
  /** The Pay tap's own request: from here the tab waits to hear how the payment ends (lib/unsettled-payment). */
  const payIntent = useCallback(async (opts?: SendOptions): Promise<IntentResult> => {
    autoSaved.current = true
    const res = await createIntent(opts)
    if ('clientSecret' in res) awaitPayment('transfer', res.bookingId)
    if ('navigate' in res) paymentHeard('transfer')
    return res
  }, [createIntent])
  const onPaid = useCallback(() => paymentHeard('transfer'), [])
  useFreshAfterPaying()

  // ── Save quietly, once, so an abandoned checkout is visible and can be
  //    recovered. Once per page load (each distinct order is its own cart
  //    hash and would otherwise leave a trail of pending rows and live
  //    PaymentIntents), never while a gift card is applied (the server spends
  //    it, and a covered fare is marked paid outright), and never navigates:
  //    this request is unattended. ──
  const detailsComplete = hydrated && !!item && Object.keys(validateTransferForm({ contact: form, legs, minDateTime })).length === 0
  useEffect(() => {
    if (!detailsComplete || autoSaved.current || giftCard) return
    const timer = window.setTimeout(() => {
      if (autoSaved.current) return
      autoSaved.current = true
      void createIntent().then((res) => {
        // This tab's earlier payment went through (see the tour page).
        if ('navigate' in res) setPaidUrl(res.navigate)
        if ('error' in res && res.error !== PAYMENT_SERVICE_UNREACHABLE) setServerError(res.error)
      })
    }, AUTO_SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [detailsComplete, giftCard, createIntent])

  const validate = useCallback((): boolean => {
    const errs = validateTransferForm({ contact: form, legs, minDateTime })
    setErrors(errs)
    if (Object.keys(errs).length) {
      blocked([...FIELD_ORDER.filter((k) => errs[k]), ...Object.keys(errs).filter((k) => !FIELD_ORDER.includes(k))])
      setAnnouncement(attentionLine(errs, FIELD_LABELS, FIELD_ORDER))
      focusFirstError(errs, FIELD_ORDER)
      return false
    }
    step('pay_tap')
    setAnnouncement('')
    return true
  }, [form, legs, minDateTime, blocked, step])

  /**
   * One field, two kinds of code. A coupon is tried first; a miss falls
   * through to the gift-card ledger so sold cards keep working. Neither call
   * reserves anything: the server applies the code for real on the Pay tap.
   */
  async function applyCode() {
    const code = codeInput.trim()
    if (!code) return
    setCodeChecking(true); setCodeError(null)
    try {
      const res = await fetch('/api/coupons/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, email: form.email.trim(), amountCents: Math.round(total * 100), bookingType: 'transfer', marginCents }) })
      const data = await res.json()
      if (data.valid) { setCoupon({ code: data.code, kind: data.kind, value: Number(data.value) }); setCodeInput(''); setMoreOpen(false); return }
      if (res.status === 429 || (data.reason && data.reason !== 'not_found')) { setCodeError(data.message ?? 'That code could not be used.'); return }
      const g = await fetch('/api/gifts/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })
      const gd = await g.json()
      // A code shaped like a gift card gets the gift card's own answer (it
      // says when a held card frees up); anything else, the coupon's.
      if (!gd.valid) { setCodeError((normalizeGiftCode(code) ? gd.message : data.message) ?? gd.message ?? data.message ?? 'That code could not be used.'); return }
      setGiftCard({ code: gd.code, balanceCents: gd.balanceCents })
      setCodeInput(''); setMoreOpen(false)
    } catch {
      setCodeError('Could not check that code. Please try again.')
    } finally { setCodeChecking(false) }
  }

  const payCardRef = useRef<HTMLDivElement>(null)
  const [payInView, setPayInView] = useState(true)
  useEffect(() => {
    const el = payCardRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setPayInView(entry.isIntersecting), { rootMargin: '0px 0px -56px 0px', threshold: 0.05 })
    io.observe(el)
    return () => io.disconnect()
  }, [hydrated, item?.id])
  const registerPay = useCallback(() => {}, [])

  const contactName = `${form.firstName.trim()} ${form.lastName.trim()}`.trim()
  const rt = tripType === 'round_trip'
  // A place not on the rate card is named by its own name (or its address,
  // when that is all it has); the hotel it is priced as is said under it.
  const endName = item ? (item.place ? item.place.name || item.place.label : item.destinationName) : ''
  // "hotel", or "port" for the cruise port, wherever a sentence names the town end of the ride.
  const end = endWord(item?.zone)
  const End = end === 'port' ? 'Port' : 'Hotel'
  const airportCode = item ? getDestination(item.destinationId)?.airport ?? null : null
  const airportEnd = item ? airportLabel(airportCode) : ''
  const routeLine = item ? (rt || fromAirport ? `${airportEnd} → ${endName}` : `${endName} → ${airportEnd}`) : ''
  const askContext = item
    ? `the ${rt ? 'round trip' : 'one way'} airport transfer ${routeLine.replace('→', 'to')} for ${item.passengers} ${item.passengers === 1 ? 'passenger' : 'passengers'}`
    : 'an airport transfer'
  const summaryFacts = ([
    hasArrivalLeg && item?.arrivalAt && LEG_TIME_RE.test(item.arrivalAt) ? { label: 'Arrive', value: formatWallClock(item.arrivalAt) } : null,
    hasDepartureLeg && item?.departureAt && LEG_TIME_RE.test(item.departureAt) ? { label: 'Pickup', value: formatWallClock(item.departureAt) } : null,
    item ? { label: item.passengers === 1 ? 'Passenger' : 'Passengers', value: String(item.passengers) } : null,
  ].filter(Boolean)) as { label: string; value: string }[]
  const derivedPickup = item?.departureAt && LEG_TIME_RE.test(item.departureAt) ? formatWallClock(item.departureAt) : ''
  // True only while the pickup is still the one we worked out from the
  // flight. The guest can move it, and the line must stop claiming otherwise.
  const standardLead = !!flightAt && LEG_TIME_RE.test(flightAt) && !!item?.departureAt && item.departureAt === pickupFromFlight(flightAt, leadMin)
  // The departure rules judge the hotel PICKUP. While it is the one worked
  // out from the flight, the flight is what the guest changes, so the message
  // sits under the flight; once they have set their own pickup, it sits with
  // the pickup and names it (it said "the flight home" about a pickup).
  const pickupOwnsError = !!errors.departureAt && !!derivedPickup && !standardLead
  const pickupError = pickupOwnsError
    ? errors.departureAt.replace(/^The flight home must be after you arrive$/, `Your ${end} pickup must be after you arrive`)
    : undefined
  // The earliest flight home the rules accept, for the picker: its pickup
  // (this hotel's lead before the flight) must clear our notice and come
  // after landing.
  const flightMin = (() => {
    if (!minDateTime) return ''
    const afterLanding = hasArrivalLeg && item?.arrivalAt && LEG_TIME_RE.test(item.arrivalAt) ? shiftWallClock(item.arrivalAt, 1) : ''
    const pickupFloor = afterLanding > minDateTime ? afterLanding : minDateTime
    return shiftWallClock(pickupFloor, leadMin) || minDateTime
  })()

  return (
    <div className="opc-wrap" style={{ minHeight: '100vh', paddingTop: 'var(--nav-h, 56px)', background: 'var(--bg-warm)' }}>
      <div style={{ borderBottom: '1px solid var(--border)', background: '#fff' }}>
        <div className="opc-topbar">
          <Link href="/transfers" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, fontSize: 13, fontFamily: FONT, fontWeight: 500, color: 'var(--text-secondary)' }}>
            <ArrowLeft size={15} /> Back
          </Link>
          <h1 style={{ fontFamily: FONT, fontWeight: 700, fontSize: 19, letterSpacing: '-0.01em' }}>Checkout</h1>
          <span aria-hidden />
        </div>
      </div>

      <div role="alert" aria-live="assertive" className="visually-hidden">{announcement}</div>

      {!hydrated ? (
        <LoadingRide />
      ) : !item ? (
        <EmptyRide />
      ) : (
        <div className="opc-body">
          <div className="opc-form">
            {/* ── 1. Your ride ── */}
            <Card className="opc-pad">
              <SectionTitle step={1} title="Your ride" sub="Change anything here before you pay." />
              <div style={{ paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
                <p style={{ fontFamily: FONT, fontSize: 13, fontWeight: 700, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--gold-text)', marginBottom: 6 }}>
                  {item.zoneLabel} · {item.zoneDuration}
                </p>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <p style={{ fontFamily: FONT, fontWeight: 700, fontSize: 19, lineHeight: 1.25, letterSpacing: '-0.01em' }}>
                    <RouteText text={routeLine} />{rt && <span style={{ fontWeight: 500, color: 'var(--text-tertiary)' }}> and back</span>}
                  </p>
                  <p style={{ fontFamily: FONT, fontWeight: 700, fontSize: 19, flexShrink: 0 }}>{formatUsd(item.priceUsd)}</p>
                </div>
                {item.place && (
                  <div style={{ marginTop: 6, fontFamily: FONT, fontSize: 14, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                    {item.place.name && item.place.address && <p>{item.place.address}</p>}
                    <p>{pricedAsLine(item.place)}</p>
                    {/* The place's name and address are Google's, shown without a map. */}
                    <p style={{ marginTop: 2 }}><span className="gmp-attr" translate="no">Google Maps</span></p>
                  </div>
                )}
                {serverError === PLACE_STALE_MESSAGE && (
                  <p role="alert" style={{ marginTop: 8, fontFamily: FONT, fontSize: 14, lineHeight: 1.5, color: '#B42318' }}>
                    {PLACE_STALE_MESSAGE}{' '}
                    <Link href={FIND_PLACE_HREF} style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 2, fontWeight: 600 }}>Find it again</Link>
                  </p>
                )}
                <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', marginTop: 6, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Car size={13} /> Private car or van, yours alone</span>
                  {item.place
                    ? <Link href={FIND_PLACE_HREF} aria-label="Change where you are staying, back to the fare page" style={{ textDecoration: 'underline', textUnderlineOffset: 2, color: 'var(--text-secondary)', minHeight: 44, padding: '0 4px', display: 'inline-flex', alignItems: 'center' }}>Change place</Link>
                    : <Link href={`/transfers?to=${item.destinationId}`} aria-label="Change hotel, back to the fare page" style={{ textDecoration: 'underline', textUnderlineOffset: 2, color: 'var(--text-secondary)', minHeight: 44, padding: '0 4px', display: 'inline-flex', alignItems: 'center' }}>Change hotel</Link>}
                </p>
              </div>

              <div>
                <div className="opc-row" style={{ flexWrap: 'wrap' }}>
                  {/* The question is longer than a one-word label, so on a narrow phone the stepper drops under it
                      instead of squeezing it into a thin column. */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 160px' }}>
                    <Users size={18} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                    <div>
                      {/* A question, and no "same fare" line beside it while the fare covers the party: next to a
                          count already filled in, "Same fare for 1 or 2" can read as "this does not matter". The
                          driver needs the right count whatever the fare, and from the third person it changes it. */}
                      <span id="opc-pax-label" style={{ display: 'block', fontFamily: FONT, fontSize: 15, fontWeight: 600 }}>How many people are riding?</span>
                      {item.passengers > INCLUDED_PASSENGERS && <span style={{ display: 'block', fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)' }}>{`Each person after ${INCLUDED_PASSENGERS} adds ${extraGuestWords(tripType)}`}</span>}
                    </div>
                  </div>
                  <Stepper value={item.passengers} min={1} max={MAX_TRANSFER_PASSENGERS} onChange={(n) => reviseItem(item.id, { passengers: n })} label="Passengers" labelledBy="opc-pax-label" />
                </div>

                <div className="opc-row" style={{ alignItems: 'stretch', flexDirection: 'column', gap: 10 }}>
                  <span style={{ fontFamily: FONT, fontSize: 15, fontWeight: 600 }}>Trip</span>
                  <div role="group" aria-label="Trip type" style={{ display: 'flex', gap: 8 }}>
                    {([
                      { v: 'round_trip' as const, label: 'Round trip', note: ROUND_TRIP_DISCOUNT > 0 ? `Both ways · ${Math.round(ROUND_TRIP_DISCOUNT * 100)}% off` : `Airport to ${end} and back` },
                      { v: 'one_way' as const, label: 'One way', note: fromAirport ? `Airport to ${end}` : `${End} to airport` },
                    ]).map((o) => {
                      const active = tripType === o.v
                      return (
                        <button key={o.v} type="button" aria-pressed={active} onClick={() => reviseItem(item.id, { tripType: o.v })}
                          style={{ flex: 1, minHeight: 52, padding: '8px 12px', borderRadius: 'var(--r-md)', border: active ? '2px solid var(--accent)' : '1px solid var(--border-strong)', background: active ? 'var(--surface)' : '#fff', cursor: 'pointer', textAlign: 'left', fontFamily: FONT }}>
                          <span style={{ display: 'block', fontSize: 15, fontWeight: 700 }}>{o.label}</span>
                          <span style={{ display: 'block', fontSize: 13, color: 'var(--text-tertiary)' }}>{o.note}</span>
                        </button>
                      )
                    })}
                  </div>
                  {!rt && (
                    <button type="button" onClick={() => reviseItem(item.id, { fromAirport: !fromAirport })}
                      style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: '4px 0', minHeight: 32, fontFamily: FONT, fontSize: 13, color: 'var(--text-secondary)', textDecoration: 'underline', textUnderlineOffset: 2, cursor: 'pointer' }}>
                      {fromAirport ? 'Going to the airport instead?' : 'Coming from the airport instead?'}
                    </button>
                  )}
                </div>

                {/* Flights */}
                <div style={{ padding: '16px 0 18px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                    <div style={{ width: 28, height: 28, borderRadius: 8, background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Plane size={14} color="#fff" /></div>
                    <div>
                      <p style={{ fontFamily: FONT, fontWeight: 700, fontSize: 15 }}>Your flights</p>
                      <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)' }}>We track your flights, so a delay never leaves you waiting.</p>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {hasArrivalLeg && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 14px 16px', borderRadius: 'var(--r-md)', background: 'var(--bg-warm)', border: '1px solid var(--border)' }}>
                        <p style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: FONT, fontSize: 13, fontWeight: 700, color: 'var(--emerald)' }}><PlaneLanding size={14} /> Arriving at {airportCode ?? 'the airport'}</p>
                        <div className="opc-grid-2">
                          <TextField id="xfer-arrival-at" fieldKey="arrivalAt" label="Flight lands" type="datetime-local" min={minDateTime} value={item.arrivalAt ?? ''} onChange={(v) => setLeg({ arrivalAt: v }, 'arrivalAt')} onBlur={() => leave('arrivalAt', item.arrivalAt)} error={errors.arrivalAt} hint={`${TIME_LABEL}, from your ticket`} format={DATETIME_VALUE_FORMAT} incompleteMessage={incompleteDateMessage('Flight lands', 'datetime')} />
                          <TextField id="xfer-arrival-flight" fieldKey="arrivalFlight" label="Arrival flight" value={item.arrivalFlight ?? ''} onChange={(v) => setLeg({ arrivalFlight: v }, 'arrivalFlight')} onFocus={() => setFlightFocus('arrivalFlight')} onBlur={() => { setFlightFocus(null); leave('arrivalFlight', item.arrivalFlight) }} error={errors.arrivalFlight} hint={airlineNudge('arrivalFlight', item.arrivalFlight) ? AIRLINE_HINT : 'As on your ticket'} hintTone={airlineNudge('arrivalFlight', item.arrivalFlight) ? 'nudge' : undefined} placeholder="e.g. AA1234" autoComplete="off" autoCapitalize="characters" />
                        </div>
                        <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', lineHeight: 1.5 }}>Your driver waits at arrivals with your name, after you clear immigration, bags and customs.</p>
                      </div>
                    )}

                    {hasDepartureLeg && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 14px 16px', borderRadius: 'var(--r-md)', background: 'var(--bg-warm)', border: '1px solid var(--border)' }}>
                        <p style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: FONT, fontSize: 13, fontWeight: 700, color: 'var(--gold-text)' }}><PlaneTakeoff size={14} /> Flying home from {airportCode ?? 'the airport'}</p>
                        <div className="opc-grid-2">
                          <TextField id="xfer-flight-at" fieldKey={pickupOwnsError ? 'departureFlightAt' : 'departureAt'} label="Flight departs" type="datetime-local" min={flightMin} value={flightAt} onChange={setFlight} onBlur={() => leave('departureAt', flightAt)} error={pickupOwnsError ? undefined : errors.departureAt} hint={`${TIME_LABEL}, from your ticket`} format={DATETIME_VALUE_FORMAT} incompleteMessage={incompleteDateMessage('Flight departs', 'datetime')} />
                          <TextField id="xfer-departure-flight" fieldKey="departureFlight" label="Departure flight" value={item.departureFlight ?? ''} onChange={(v) => setLeg({ departureFlight: v }, 'departureFlight')} onFocus={() => setFlightFocus('departureFlight')} onBlur={() => { setFlightFocus(null); leave('departureFlight', item.departureFlight) }} error={errors.departureFlight} hint={airlineNudge('departureFlight', item.departureFlight) ? AIRLINE_HINT : 'As on your ticket'} hintTone={airlineNudge('departureFlight', item.departureFlight) ? 'nudge' : undefined} placeholder="e.g. AA4321" autoComplete="off" autoCapitalize="characters" />
                        </div>
                        {derivedPickup ? (
                          <div data-field={pickupOwnsError ? 'departureAt' : undefined} style={{ fontFamily: FONT, fontSize: 13, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                            <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{End} pickup {derivedPickup}</span>{standardLead ? `, ${leadHoursText(leadMin)} before your flight.` : ', the time you chose.'}{' '}
                            <button type="button" onClick={() => setAdjustPickup((a) => !a)}
                              aria-label={adjustPickup ? `Done adjusting the ${end} pickup time` : `Adjust the ${end} pickup time`}
                              aria-describedby={pickupError && !adjustPickup ? 'xfer-pickup-error' : undefined}
                              style={{ background: 'none', border: 'none', padding: '6px 8px', margin: '0 -8px', minHeight: 32, font: 'inherit', color: 'inherit', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 2 }}>
                              {adjustPickup ? 'Done' : 'Adjust'}
                            </button>
                            {adjustPickup && (
                              <div style={{ marginTop: 10, maxWidth: 300 }}>
                                <TextField id="xfer-departure-at" label={`Pickup time at the ${end}`} type="datetime-local" min={hasArrivalLeg && item.arrivalAt ? item.arrivalAt : minDateTime} value={item.departureAt ?? ''} onChange={(v) => setLeg({ departureAt: v, pickupChosen: true }, 'departureAt')} onBlur={() => leave('departureAt', item.departureAt)} error={pickupError} hint="Earlier is safer than later on departure day." format={DATETIME_VALUE_FORMAT} incompleteMessage={incompleteDateMessage(`Pickup time at the ${end}`, 'datetime')} />
                              </div>
                            )}
                            {pickupError && !adjustPickup && (
                              <p id="xfer-pickup-error" style={{ fontFamily: FONT, fontSize: 13, color: '#b00020', marginTop: 6, lineHeight: 1.4 }}>{pickupError}</p>
                            )}
                          </div>
                        ) : (
                          <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', lineHeight: 1.5 }}>We set your {end} pickup {leadHoursText(leadMin)} before the flight, as flights to the United States clear US customs in Nassau, and confirm it by email.</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </Card>

            {/* ── 2. Your details ── */}
            <Card className="opc-pad">
              <SectionTitle step={2} title="Your details" sub="For your confirmation, and so your driver can reach you at the airport." />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="opc-grid-2">
                  <TextField id="xfer-first" fieldKey="firstName" label="First name" value={form.firstName} onChange={setField('firstName')} error={errors.firstName} autoComplete="given-name" placeholder="First name" />
                  <TextField id="xfer-last" fieldKey="lastName" label="Last name" value={form.lastName} onChange={setField('lastName')} error={errors.lastName} autoComplete="family-name" placeholder="Last name" />
                </div>
                <TextField id="xfer-email" fieldKey="email" label="Email" type="email" inputMode="email" value={form.email} onChange={setField('email')} onBlur={() => leave('email', form.email)} error={errors.email} autoComplete="email" placeholder="you@email.com" hint="Your confirmation and driver details go here." />
                <TextField id="xfer-phone" fieldKey="phone" label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={setField('phone')} onBlur={() => leave('phone', form.phone)} error={errors.phone} autoComplete="tel" placeholder="+1 (555) 000-0000" hint="WhatsApp works. Your driver uses it on the day." />
              </div>
              {/* Shown, not hidden behind a disclosure. A child seat or a
                  wheelchair is the kind of thing a guest mentions only if the
                  box is in front of them, and it is far cheaper to read here
                  than to discover at the kerb. */}
              <div style={{ marginTop: 18 }}>
                <label htmlFor="xfer-note" style={{ display: 'block', fontFamily: FONT, fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Anything we should know? <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>Optional</span>
                </label>
                <textarea id="xfer-note" className="field-input" rows={3} value={form.specialRequests} onChange={(e) => setField('specialRequests')(e.target.value)}
                  placeholder="A child seat, extra luggage, a stop on the way, a wheelchair to fit in"
                  style={{ fontSize: 16, minHeight: 88, padding: 12, background: '#fff', width: '100%', resize: 'vertical', borderColor: 'rgba(23,22,20,0.16)' }} />
              </div>
            </Card>

            <div className="opc-mobile-only">
              <RideSummary item={item} formatUsd={formatUsd} giftCard={giftCard} giftPreview={giftPreview} coupon={coupon} couponPreview={couponPreview}
                codeInput={codeInput} setCodeInput={setCodeInput} codeChecking={codeChecking} codeError={codeError} applyCode={applyCode} moreOpen={moreOpen} setMoreOpen={setMoreOpen}
                removeGift={() => { setGiftCard(null); setCodeError(null) }} removeCoupon={() => { setCoupon(null); setCodeError(null) }} finalTotal={finalTotal} openPolicy={() => setLegal('cancellation')} facts={summaryFacts} />
            </div>

            {/* ── 3. Payment ── */}
            <div ref={payCardRef}>
              <Card className="opc-pad opc-card-pay">
                <SectionTitle step={3} title="Payment" sub={paidUrl ? 'Already paid.' : amountCents >= 50 ? `${formatUsd(finalTotal)} today. Nothing is charged until you press the button below.` : 'Nothing to charge today.'} />
                {paidUrl ? <PaidAlready href={paidUrl} /> : <DeferredPaymentPanel
                  amountCents={amountCents}
                  returnUrl="/transfers/confirm"
                  payLabel={amountCents >= 50 ? `Pay ${formatUsd(finalTotal)}` : 'Complete booking'}
                  validate={validate}
                  createIntent={payIntent}
                  onPaid={onPaid}
                  registerPay={registerPay}
                  billing={{ name: contactName || undefined, email: form.email.trim() || undefined, phone: form.phone.trim() || undefined }}
                  purchaseMatch={{ email: form.email, phone: form.phone, firstName: form.firstName, lastName: form.lastName }}
                  externalError={serverError}
                  onAmountResolved={(usd) => setServerDue(usd)}
                  footer={<><Reassurance lines={['Stripe takes the payment. We never see your card number.', hasArrivalLeg ? 'Your driver waits at arrivals with your name. We send their name, vehicle and plate before pickup.' : `Your driver picks you up at ${end === 'port' ? 'the port' : 'your hotel'}. We send their name, vehicle and plate before pickup.`]} /><AskFirst place="transfer_checkout" context={askContext} /></>}
                >
                  <p style={{ marginTop: 18, fontFamily: FONT, fontSize: 13, lineHeight: 1.55, color: 'var(--text-tertiary)' }}>
                    By paying you agree to the <LinkButton onClick={() => setLegal('terms')}>Terms</LinkButton> and the <LinkButton onClick={() => setLegal('cancellation')}>Cancellation Policy</LinkButton>.
                  </p>
                </DeferredPaymentPanel>}
              </Card>
            </div>
          </div>

          <aside className="opc-rail" aria-label="Order summary">
            <RideSummary item={item} formatUsd={formatUsd} giftCard={giftCard} giftPreview={giftPreview} coupon={coupon} couponPreview={couponPreview}
              codeInput={codeInput} setCodeInput={setCodeInput} codeChecking={codeChecking} codeError={codeError} applyCode={applyCode} moreOpen={moreOpen} setMoreOpen={setMoreOpen}
              removeGift={() => { setGiftCard(null); setCodeError(null) }} removeCoupon={() => { setCoupon(null); setCodeError(null) }} finalTotal={finalTotal} openPolicy={() => setLegal('cancellation')} facts={summaryFacts} />
          </aside>
        </div>
      )}

      {hydrated && item && (
        <div className="opc-sticky" data-visible={!payInView} aria-hidden={payInView}>
          <div>
            <span className="opc-sticky-label">Total</span>
            <span className="opc-sticky-total opc-num">{formatUsd(finalTotal)}</span>
          </div>
          <button type="button" className="btn-primary" tabIndex={payInView ? -1 : 0}
            onClick={() => { if (!validate()) return; payCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>
            Continue to payment
          </button>
        </div>
      )}

      {legal === 'terms' && <LegalModal kind="terms" onClose={() => setLegal(null)} />}
      {legal === 'cancellation' && <LegalModal kind="terms" answer="cancellation" onClose={() => setLegal(null)} />}
      {/* removeItem stays reachable for a guest who changes their mind entirely. */}
      {hydrated && item && (
        <p style={{ textAlign: 'center', padding: '0 16px 24px', fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)' }}>
          Not this ride? <button type="button" onClick={() => removeItem(item.id)} style={{ background: 'none', border: 'none', padding: '12px 4px', font: 'inherit', color: 'inherit', textDecoration: 'underline', cursor: 'pointer', minHeight: 44, display: 'inline-flex', alignItems: 'center' }}>Remove it</button> and start again.
        </p>
      )}
    </div>
  )
}

function LoadingRide() {
  return (
    <div className="opc-body" aria-busy="true" aria-live="polite">
      <div className="opc-form">
        <Card style={{ padding: 18, minHeight: 200 }}>
          <div className="opc-shimmer" style={{ height: 12, width: '30%', borderRadius: 6 }} />
          <div className="opc-shimmer" style={{ height: 20, width: '70%', borderRadius: 6, marginTop: 10 }} />
          <div className="opc-shimmer" style={{ height: 48, borderRadius: 12, marginTop: 22 }} />
          <div className="opc-shimmer" style={{ height: 48, borderRadius: 12, marginTop: 12 }} />
          <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', marginTop: 16 }}>Loading your ride…</p>
        </Card>
      </div>
      <aside className="opc-rail"><Card style={{ padding: 18, minHeight: 160 }}><div className="opc-shimmer" style={{ height: 16, width: '50%', borderRadius: 6 }} /></Card></aside>
    </div>
  )
}

function EmptyRide() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', padding: '48px 24px', textAlign: 'center' }}>
      <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
        <Car size={24} color="var(--text-tertiary)" />
      </div>
      <h2 style={{ fontSize: 20, fontFamily: FONT, fontWeight: 700, marginBottom: 8 }}>No ride in your cart yet</h2>
      <p style={{ fontSize: 15, color: 'var(--text-tertiary)', fontFamily: FONT, marginBottom: 24, maxWidth: 320 }}>Pick your hotel on the transfers page and the fare lands here, ready to book.{'\u00A0'}🇧🇸</p>
      <Link href="/transfers" className="btn-primary" style={{ height: 46, padding: '0 28px', fontSize: 15, display: 'inline-flex', alignItems: 'center' }}>Get a fare</Link>
    </div>
  )
}

function RideSummary(p: {
  item: TransferCartItem
  formatUsd: (n: number) => string
  giftCard: { code: string; balanceCents: number } | null
  giftPreview: number
  coupon: { code: string; kind: 'percent' | 'fixed'; value: number } | null
  couponPreview: number
  codeInput: string
  setCodeInput: (v: string) => void
  codeChecking: boolean
  codeError: string | null
  applyCode: () => void
  moreOpen: boolean
  setMoreOpen: (b: boolean) => void
  removeGift: () => void
  removeCoupon: () => void
  finalTotal: number
  openPolicy: () => void
  facts: { label: string; value: string }[]
}) {
  const { item, formatUsd } = p
  const rt = item.tripType === 'round_trip'
  return (
    <Card>
      <div className="opc-pad-x" style={{ paddingTop: 20, paddingBottom: 14 }}>
        <h2 className="opc-eyebrow" style={{ marginBottom: 10 }}>Order Summary</h2>
        <p style={{ fontFamily: FONT, fontWeight: 700, fontSize: 15, lineHeight: 1.3, letterSpacing: '-0.01em', marginBottom: 4 }}>
          {rt ? 'Round trip' : 'One way'}, {item.place ? item.place.name || item.place.label : item.destinationName}
        </p>
        {p.facts.length > 0 && (
          <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {p.facts.map((f) => (
              <li key={f.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)' }}>
                <span>{f.label}</span>
                <span style={{ color: 'var(--text-primary)', fontWeight: 600, textAlign: 'right', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.value}</span>
              </li>
            ))}
          </ul>
        )}
        <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', lineHeight: 1.5 }}>
          Private car or van{rt && ROUND_TRIP_DISCOUNT > 0 ? `, ${Math.round(ROUND_TRIP_DISCOUNT * 100)}% round-trip saving included` : ''}
        </p>
      </div>
      <div className="opc-pad-x" style={{ paddingTop: 12, paddingBottom: 18, background: 'var(--bg-warm)', borderTop: '1px solid var(--border)', borderRadius: '0 0 var(--r-xl) var(--r-xl)' }}>
        <CodeField coupon={p.coupon} couponPreview={p.couponPreview} giftCard={p.giftCard} giftPreview={p.giftPreview}
          codeInput={p.codeInput} setCodeInput={p.setCodeInput} codeChecking={p.codeChecking} codeError={p.codeError} applyCode={p.applyCode}
          removeCoupon={p.removeCoupon} removeGift={p.removeGift} formatUsd={formatUsd} moreOpen={p.moreOpen} setMoreOpen={p.setMoreOpen} />
        <div className="opc-num" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontFamily: FONT, fontWeight: 700, fontSize: 20, marginTop: 10, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <span>Total</span><span>{formatUsd(p.finalTotal)}</span>
        </div>
        <p style={{ marginTop: 8, fontSize: 13, lineHeight: 1.5, color: 'var(--text-tertiary)', fontFamily: FONT }}>
          The bridge toll and two bags each are included. <LinkButton onClick={p.openPolicy}>Cancellation policy</LinkButton>
        </p>
      </div>
    </Card>
  )
}
