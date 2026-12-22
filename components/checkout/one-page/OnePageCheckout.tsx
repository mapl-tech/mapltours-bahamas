'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { ArrowLeft, Award, CalendarDays, MapPin, ShoppingBag, Users } from 'lucide-react'
import { useCartStore, DAILY_HOUR_LIMIT } from '@/lib/cart'
import { DAY_LIMIT_MIN, formatDayTime } from '@/lib/day-hours'
import { couponDiscountCents } from '@/lib/coupons'
import { normalizeGiftCode } from '@/lib/gift-cards'
import { priceTourCart } from '@/lib/checkout-pricing'
import CodeField from './CodeField'
import { tourPrice, perTravelerPrice, placeLabel, isZonePriced, zoneSells, notSoldOnlineLine, experiences, type Experience } from '@/lib/experiences'
import { zoneOfPickup, pickupNeedsArea } from '@/lib/tour-zone-of'
import { areaPickups, isAreaPickup, everyTourStartsAt, pickupRefusal } from '@/lib/area-pickups'
import { AREA_TOWN, onlyZone, shownCheckoutZone } from '@/lib/stay-area'
import { TOUR_ZONES, TOUR_ZONE_LABEL, isTourZone, type TourZone } from '@/lib/tour-zones'
import { earliestBookableExperienceDate } from '@/lib/booking-window'
import { getStoredAttribution } from '@/lib/attribution'
import { trackBeginCheckout, trackCheckoutStep, trackCheckoutMissing, type CheckoutStep } from '@/lib/analytics'
import { planDay, dayParts, dayTime, daysOf, type DayTime } from '@/lib/day-route'
import { useAvailableReward } from '@/lib/tour-videos'
import { useI18n } from '@/lib/i18n'
import { useFocusTrap } from '@/lib/use-focus-trap'
import { validateTourForm, validateContact, orderKey, readCheckoutAnswer, formatDate, PAYMENT_SERVICE_UNREACHABLE, DATE_VALUE_FORMAT, incompleteDateMessage, attentionLine, messageOnLeave, reconcileShown, zonePickupErrors, type FieldErrors, type ZoneRule } from '@/lib/checkout-form'
import LegalModal from '@/components/checkout/LegalModal'
import TripTimeBar from '@/components/TripTimeBar'
import DayFlow from '@/components/DayFlow'
import DeferredPaymentPanel, { type IntentResult } from './DeferredPaymentPanel'
import { createIntentSession, type PostOutcome, type SendOptions } from './intent-session'
import PaidAlready from './PaidAlready'
import { useAuth } from '@/lib/supabase/auth-context'
import { withAccountDetails } from '@/lib/account-details'
import { useFreshAfterPaying } from './useFreshAfterPaying'
import { awaitPayment, awaitedPayment, paymentHeard, unheardOrders } from '@/lib/unsettled-payment'
import AskFirst from '@/components/AskFirst'
import { Card, SectionTitle, TextField, SelectField, Stepper, Disclosure, Reassurance, LinkButton, focusFirstError } from './fields'
import { useHydrated } from './useHydrated'
import { isTourPaused, pausedCheckoutLine } from '@/lib/tour-pause'
import { EATS } from '@/lib/eats'
import { BRAND, COUNTRY, HOME_CITY } from '@/lib/region'
import { PICKUP_PLACES, OTHER_PLACE, OTHER_PLACE_LABEL, isListedPlace, placeShown } from './pickup-places'
import Arrow from '@/components/ui/Arrow'

/**
 * The tour checkout, on one page.
 *
 * Top to bottom: the trip (what, how many, which day, where from), the
 * guest's details, payment with the waiver line and the pay button. The
 * card form is on the page from the start (deferred intent); the pending
 * booking and PaymentIntent are created by the same /api/checkout call the
 * two-step flow used, either quietly once the details are complete (so an
 * abandoned checkout is visible to the admin and the recovery email) or on
 * the Pay tap, whichever comes first. The server prices the cart, owns the
 * booking row and mints the intent; nothing here can move money on its own.
 *
 * Why there is no pickup-time field: the time is set from the tour's start
 * and the hotel's drive time by the operator, and asking a first-time guest
 * to invent it was the first blank field on the old page. Why there is no
 * country field: Stripe reads it from the card. Why the day builder is
 * collapsed: for a one-tour cart it sat between the guest and the form.
 */

const FONT = 'var(--font-dm-sans)'
const FIELD_ORDER = ['tripDate', 'pickup', 'pickupName', 'pickupArea', 'firstName', 'lastName', 'email', 'phone', 'waiver']
/** The visible label of each field, for the line announced when Pay finds problems. */
const FIELD_LABELS: Record<string, string> = {
  tripDate: 'Trip date', pickup: 'Where we pick you up', pickupName: 'Hotel or villa name', pickupArea: 'Area', firstName: 'First name', lastName: 'Last name',
  email: 'Email', phone: 'Phone', waiver: 'the Activity Waiver box',
}

/**
 * The tour rules, plus one this page owns: "Other hotel or villa" with no
 * name is not a place a driver can go. The quiet save still runs on it (so an
 * abandoned checkout stays visible), and Pay rewrites the saved row's pickup
 * with the name, but Pay needs the name first.
 */
function tourRules(input: Parameters<typeof validateTourForm>[0], zone?: ZoneRule, spot?: SpotRule | null): FieldErrors {
  const e = validateTourForm(input)
  if (input.pickup === OTHER_PLACE) e.pickupName = 'Add the name of your hotel or villa'
  // A tour priced by where the guest is staying needs a pickup we can price:
  // the area of a hotel no list knows, and a zone the tour is sold in.
  const out = { ...e, ...zonePickupErrors(input.pickup, zone) }
  // The airport or the cruise port, for a tour that does not start there:
  // said on the field the guest chose it in (the list, or the typed name).
  if (spot && !out[spot.key]) out[spot.key] = spot.message
  return out
}

/** A pickup a tour in the cart does not start from (lib/area-pickups pickupRefusal), and the field that named it. */
type SpotRule = { key: 'pickup' | 'pickupName'; message: string }

/** The area choices for a hotel or villa no list knows, west to east, then "elsewhere". */
const ELSEWHERE = 'elsewhere'

/** The line under "Guests": how the party size moves the price. */
function guestsNote(e: Pick<Experience, 'pricing'>, guests: number): string {
  const p = e.pricing
  if (p.mode !== 'group') return 'Priced per guest'
  if (p.perPersonAddon) return 'Each guest adds to the price'
  if (guests > p.tierMax) return isZonePriced(p) ? `Each guest over ${p.tierMax} adds to the price` : `Groups over ${p.tierMax} are priced per guest`
  return `One price for up to ${p.tierMax}`
}
const AUTO_SAVE_DELAY_MS = 2500

/** What makes two requests the same priced order: the lines, the claimed total, the codes and the reward. */
function pricingKeyOf(p: Record<string, unknown>): string {
  return orderKey({ items: p.items, amount: p.amount, gift: p.giftCode ?? '', coupon: p.couponCode ?? '', reward: p.applyReward })
}

type Form = { firstName: string; lastName: string; email: string; phone: string; specialRequests: string }
const EMPTY_FORM: Form = { firstName: '', lastName: '', email: '', phone: '', specialRequests: '' }

export default function OnePageCheckout() {
  const hydrated = useHydrated(useCartStore)
  const { items, stops, pickup, pickupArea, pickupZone, stayArea, setPickup, setPickupArea, setPickupZone, setDropoff, updateDate, updateTravelers, removeItem, fee, isDayOverLimit, dayTimesByDate, pickupTime } = useCartStore()
  const { t, formatUsd } = useI18n()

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
  const [waiver, setWaiver] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [legal, setLegal] = useState<'waiver' | 'terms' | 'cancellation' | null>(null)
  const [limitOpen, setLimitOpen] = useState(false)
  const [dayOpen, setDayOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [minDate, setMinDate] = useState('')
  useEffect(() => { setMinDate(earliestBookableExperienceDate(new Date())) }, [])

  // ── One field for any code: a coupon (a price reduction, tours only) or a
  //    gift card (prepaid value). Both are checked here and applied only
  //    server-side; the page never trusts its own arithmetic for the charge. ──
  const [codeInput, setCodeInput] = useState('')
  const [giftCard, setGiftCard] = useState<{ code: string; balanceCents: number } | null>(null)
  const [coupon, setCoupon] = useState<{ code: string; kind: 'percent' | 'fixed'; value: number } | null>(null)
  const [codeChecking, setCodeChecking] = useState(false)
  const [codeError, setCodeError] = useState<string | null>(null)

  // ── Video reward (auto-applied when the guest has one unused) ──
  const availableReward = useAvailableReward()
  const [rewardApplied, setRewardApplied] = useState(true)
  const activeReward = rewardApplied ? availableReward : null
  // The server refused the reward because another live checkout holds it
  // (409 rewardConflict). The box is unticked for them and this says why;
  // a change the guest makes to the box themselves clears it.
  const [rewardConflict, setRewardConflict] = useState(false)
  const chooseReward = useCallback((b: boolean) => { setRewardApplied(b); setRewardConflict(false) }, [])

  // ── Where the tours are priced from ──
  // A tour priced by where the guest is staying (none today) takes
  // the zone of the pickup: a listed place or a known hotel says it
  // itself; a hotel or villa no list knows needs the guest to name its area.
  // The server works the zone out again from the same pickup and area
  // (lib/tour-zone-of zoneOfPickup), so the two always agree.
  const zonedItems = items.filter((i) => isZonePriced(i.pricing))
  const needsArea = zonedItems.length > 0 && pickupNeedsArea(pickup)
  const zone: TourZone | null = zoneOfPickup(pickup, needsArea ? pickupArea : null)
  const unsold = zonedItems.find((i) => !zoneSells(i.pricing, zone)) ?? null
  const unsoldTitle = unsold ? unsold.title : null
  // Where it IS booked and what to do: write for a price or remove it (never
  // "choose another pickup": a guest cannot move hotels to buy a tour).
  const unsoldLine = unsold ? notSoldOnlineLine(unsold.title, unsold.pricing, zone) : null
  const hasZoned = zonedItems.length > 0
  const zoneRule = useMemo<ZoneRule | undefined>(
    () => (hasZoned ? { needsArea, area: pickupArea, unsoldTitle, unsoldLine } : undefined),
    [hasZoned, needsArea, pickupArea, unsoldTitle, unsoldLine],
  )
  // A tour paused since it went into this cart (lib/tour-pause): the server
  // refuses the whole cart while it is there, so the page says so on its
  // line, never saves the booking quietly, and Pay goes to its Remove.
  const pausedItem = items.find((i) => isTourPaused(i.id)) ?? null
  // What the page SHOWS before a pickup is chosen: the area the guest said
  // they are staying in (lib/stay-area), so the total they saw on the tour is
  // the total here. Display only: with a pickup chosen it IS `zone` (the
  // expression below), and nothing is sent to the server without one (the
  // quiet save and Pay both need the pickup), so every request body and the
  // server's price are exactly what they were (lib/stay-area shownCheckoutZone).
  // Where the guest said they are staying, else the one area every tour is
  // sold from while there is one (lib/stay-area onlyZone). Add to Trip records
  // it, but a cart an assistant's link filled (lib/webmcp-tools addTourToCart)
  // never passed that button, and its pickup list opened with no hotel in it,
  // only "Other hotel or villa" (Dec 20 2026).
  const stay: TourZone | null = stayArea ?? onlyZone()
  const shownZone: TourZone | null = shownCheckoutZone(zone, pickup, stay)
  const shownUnsold = zonedItems.find((i) => !zoneSells(i.pricing, shownZone)) ?? null
  // Until the zone is known a tour priced by area shows its "from" price.
  const priceIsFrom = !!shownUnsold
  // The guest HAS said where they are staying, and the tour is not sold from
  // there. Different from "not chosen yet": the payment card used to tell
  // both "Your total is set once you choose where we pick you up", to a
  // guest who had just chosen.
  const notSoldHere = !!unsold && !!pickup && pickup !== OTHER_PLACE && (!needsArea || !!pickupArea)
  // The cart drawer prices from the zone the store holds; keep it in step.
  useEffect(() => { if (hydrated && pickupZone !== zone) setPickupZone(zone) }, [hydrated, zone, pickupZone, setPickupZone])
  // A chosen pickup says where the guest is staying, so the tour pages price
  // from its area too (lib/stay-area). Never the other way round here.
  useEffect(() => { if (hydrated && zone && stayArea !== zone) useCartStore.setState({ stayArea: zone }) }, [hydrated, zone, stayArea])

  // ── Money, computed exactly as the server will ──
  const baseTotal = items.reduce((sum, i) => sum + tourPrice(i.pricing, i.travelers, shownZone), 0)
  const rewardDiscount = activeReward ? Math.round(baseTotal * (activeReward.percent / 100)) : 0
  const afterReward = Math.max(0, baseTotal - rewardDiscount)
  // The coupon comes off after the reward, in the same integer cents the
  // server computes (lib/coupons), so the preview and the charge agree.
  // Capped at MAPL's margin after the reward, exactly as the server caps it.
  // The cart's fee() is 0 under all-in pricing (the margin is inside each
  // price), so the margin comes from the same pure pricing the server runs:
  // the customer total minus the operators' cost, minus the reward.
  // When the cart cannot be priced here (a line the catalog no longer has),
  // no margin is sent and the server decides on its own figures at Pay.
  const marginCents = useMemo<number | undefined>(() => {
    if (!items.length) return undefined
    try {
      const p = priceTourCart(items.map((i) => ({ id: i.id, travelers: i.travelers, date: i.date })), {}, { zone: shownZone })
      return Math.max(0, Math.round((p.fee - rewardDiscount) * 100))
    } catch { return undefined }
  }, [items, rewardDiscount, shownZone])
  const couponPreviewLocal = coupon
    ? Math.min(couponDiscountCents(coupon.kind, coupon.value, Math.round(afterReward * 100)), marginCents ?? Number.MAX_SAFE_INTEGER) / 100
    : 0
  const [serverCoupon, setServerCoupon] = useState<number | null>(null)
  const couponPreview = serverCoupon ?? couponPreviewLocal
  const afterCoupon = Math.max(0, afterReward - couponPreview)
  const giftPreviewLocal = giftCard ? Math.min(giftCard.balanceCents / 100, afterCoupon) : 0
  const [serverGift, setServerGift] = useState<number | null>(null)
  const [serverDue, setServerDue] = useState<number | null>(null)
  const giftPreview = serverGift ?? giftPreviewLocal
  const finalTotal = serverDue ?? Math.max(0, afterCoupon - giftPreview)
  const amountCents = Math.round(finalTotal * 100)

  // The cart is ONE day with ONE party. Older carts could hold mixed lines;
  // collapse stragglers onto the first line so what is shown is what is sent.
  useEffect(() => {
    if (items.length < 2) return
    const first = items[0]
    if (!items.every((i) => i.date === first.date)) items.forEach((i) => updateDate(i.id, first.date))
    if (!items.every((i) => i.travelers === first.travelers)) items.forEach((i) => updateTravelers(i.id, first.travelers))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  const tripDate = items[0]?.date ?? ''
  // Opening line of a WhatsApp or email question, so the reply can be specific.
  const askContext = items.length
    ? `${items.map((i) => i.title).join(' and ')}${tripDate ? ` on ${formatDate(tripDate)}` : ''} for ${items[0].travelers} ${items[0].travelers === 1 ? 'person' : 'people'}`
    : 'a tour'
  // A cart persisted from an earlier visit can hold a date that has since
  // fallen inside the booking window. Saying so here beats letting the guest
  // fill the whole form and meet it at the pay button.
  const dateTooSoon = !!tripDate && !!minDate && tripDate < minDate
  const guests = items[0]?.travelers ?? 1

  const setField = (k: keyof Form) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }))
    if (errors[k]) setErrors((e) => { const n = { ...e }; delete n[k]; return n })
  }
  const setPlace = (v: string) => {
    setPickup(v); setDropoff(v)
    if (errors.pickup) setErrors((e) => { const n = { ...e }; delete n.pickup; return n })
  }
  const setDate = (v: string) => {
    items.forEach((i) => updateDate(i.id, v))
    if (errors.tripDate) setErrors((e) => { const n = { ...e }; delete n.tripDate; return n })
  }
  const setGuests = (n: number) => items.forEach((i) => updateTravelers(i.id, n))

  // "Other hotel or villa" is a choice the guest makes in the list, held
  // here, not something read off the pickup: a name typed into the box can
  // equal a listed hotel partway through a longer one ("Atlantis"), and the
  // box must not vanish under their fingers. The name is kept apart too, so
  // trying a listed hotel and coming back does not lose it.
  const [otherMode, setOtherMode] = useState(false)
  const [otherName, setOtherName] = useState('')

  // ── Where the tours may start ──
  // The airport and the cruise port are offered only when every tour in the
  // cart starts there (lib/area-pickups): the ride to the dolphins starts at a
  // hotel or villa. A pickup already held (an older cart, a booking link, a
  // name typed as "Other") is left as it is, and its field says why it cannot
  // be kept; the server refuses it in the same words (lib/checkout-pricing).
  // The catalogue's own tour, not the cart's copy: a cart can be days old.
  const cartTours = useMemo(() => items.map((i) => experiences.find((e) => e.id === i.id) ?? i), [items])
  const airportOpen = everyTourStartsAt(cartTours, 'airport')
  const portOpen = everyTourStartsAt(cartTours, 'cruise')
  const spotRefusal = useMemo(() => pickupRefusal(cartTours, pickup), [cartTours, pickup])
  const spotRule = useMemo<SpotRule | null>(() => (spotRefusal ? { key: otherMode ? 'pickupName' : 'pickup', message: spotRefusal } : null), [spotRefusal, otherMode])
  /** A place the list offers: every hotel, and the airport or the port when every tour starts there (or it is the pickup held). */
  const offered = (name: string) => {
    const kind = PICKUP_PLACES.find((p) => p.name === name)?.kind
    if (kind !== 'airport' && kind !== 'cruise') return true
    return name === pickup || (kind === 'airport' ? airportOpen : portOpen)
  }
  const placeHint = `${airportOpen && portOpen ? 'Your hotel or villa, the airport or the cruise port.' : airportOpen ? 'Your hotel or villa, or the airport.' : portOpen ? 'Your hotel or villa, or the cruise port.' : 'Your hotel or villa.'} We bring you back to the same place.`

  // The rules as they stand right now: the message a field gets when the
  // guest leaves it, and the test that clears a message once it is fixed.
  // Same function Pay runs, so the two can never disagree.
  const liveErrors = useMemo(() => tourRules({ contact: form, pickup, tripDate, waiverAccepted: waiver }, zoneRule, spotRule), [form, pickup, tripDate, waiver, zoneRule, spotRule])
  useEffect(() => { setErrors((shown) => reconcileShown(shown, liveErrors)) }, [liveErrors])
  const leave = (k: string, v: string) => {
    const m = messageOnLeave(liveErrors, k, v)
    if (m) setErrors((e) => (e[k] === m ? e : { ...e, [k]: m }))
  }

  // A pickup the list does not have (an agent's booking link, an older cart)
  // opens in this mode with its name in the box. Read once, after hydration.
  const otherSeeded = useRef(false)
  useEffect(() => {
    if (!hydrated || otherSeeded.current) return
    otherSeeded.current = true
    if (pickup && !isListedPlace(pickup) && !isAreaPickup(pickup)) {
      setOtherMode(true)
      setOtherName(pickup === OTHER_PLACE ? '' : pickup)
    }
  }, [hydrated, pickup])
  const choosePlace = (v: string) => {
    if (v === OTHER_PLACE) {
      setOtherMode(true)
      setPlace(otherName.trim() || OTHER_PLACE)
      // They have said where they are staying: the area question starts there.
      if (!pickupArea && stay) setPickupArea(stay)
      return
    }
    setOtherMode(false)
    setPlace(v)
  }
  // The pickup list opens on this area's hotels (lib/area-pickups): the
  // chosen pickup's area, else where the guest said they are staying.
  const listArea: TourZone | null = zone ?? stay
  const areaList = useMemo(() => (listArea ? areaPickups(listArea) : []), [listArea])
  const inAreaList = (name: string) => areaList.includes(name)
  const typeOtherName = (v: string) => {
    setOtherName(v)
    setPlace(v.trim() || OTHER_PLACE)
  }
  const chooseArea = (v: string) => {
    setPickupArea(v)
    if (errors.pickupArea) setErrors((e) => { const n = { ...e }; delete n.pickupArea; return n })
  }

  // Where a guest stops on this page (lib/analytics trackCheckoutStep): each
  // step once per page load, and each field a refused Pay names once.
  const stepsSent = useRef<Set<CheckoutStep>>(new Set())
  const step = useCallback((s: CheckoutStep) => {
    if (stepsSent.current.has(s)) return
    stepsSent.current.add(s)
    trackCheckoutStep('tour', s)
  }, [])
  const missingSent = useRef<Set<string>>(new Set())
  const blocked = useCallback((fields: string[]) => {
    step('pay_blocked')
    const fresh = fields.filter((f) => !missingSent.current.has(f))
    fresh.forEach((f) => missingSent.current.add(f))
    if (fresh.length) trackCheckoutMissing('tour', fresh)
  }, [step])
  const tripReady = !!pickup && !!tripDate && !liveErrors.pickup && !liveErrors.pickupName && !liveErrors.pickupArea && !liveErrors.tripDate
  const contactReady = !liveErrors.firstName && !liveErrors.lastName && !liveErrors.email && !liveErrors.phone
  useEffect(() => {
    if (!hydrated || items.length === 0) return
    step('view')
    if (tripReady) step('trip_ready')
    if (contactReady) step('contact_ready')
  }, [hydrated, items.length, tripReady, contactReady, step])

  // ── The order, as the server will receive it ──
  const body = useMemo(() => ({
    amount: afterReward,
    items: items.map((i) => ({ id: i.id, title: i.title, destination: i.destination, travelers: i.travelers, date: i.date, price: i.price })),
    customer: {
      email: form.email.trim(),
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      phone: form.phone.trim(),
      pickup,
      // Only for a hotel or villa no list knows, in a cart with a tour priced
      // by area; the server ignores it for any pickup it can place itself.
      pickupArea: needsArea && isTourZone(pickupArea) ? pickupArea : undefined,
      // Tours return to the pickup point. Admin, dispatch and the operator
      // alert all read the column, so it is mirrored rather than left null.
      dropoff: pickup,
      pickupTime,
      specialRequests: [
        form.specialRequests.trim(),
        stops.length > 0
          ? `Requested free food stops: ${planDay({ items, stops }).nodes.flatMap((n, i, all) =>
              n.kind === 'stop'
                ? [`${n.stop.name} (${n.stop.town}) after ${[...all.slice(0, i)].reverse().find((p) => p.kind === 'experience')?.title ?? 'your tour'}`]
                : []
            ).join('; ')}`
          : '',
      ].filter(Boolean).join('\n'),
    },
    breakdown: { subtotal: baseTotal, fee: fee(), rewardDiscount },
    applyReward: rewardApplied,
    giftCode: giftCard?.code,
    couponCode: coupon?.code,
    // The waiver is required client-side today and by the server once the
    // waiver migration ships; sending it now keeps both versions happy.
    waiverAccepted: waiver,
  }), [afterReward, items, form, pickup, needsArea, pickupArea, pickupTime, stops, baseTotal, fee, rewardDiscount, rewardApplied, giftCard, coupon, waiver])

  // Any change to what is bought invalidates the server's last answer.
  /**
   * The quiet save omits `waiverAccepted` rather than sending it as false.
   * The server enforces the tick only when the field is PRESENT, so omitting
   * it lets the pending row exist before the guest has ticked anything, and
   * the Pay request (which does carry `waiverAccepted: true`) reuses that
   * same row by cart hash and stamps the acceptance on it. The hash covers
   * items, total, email and gift code, never the waiver, so this is one row.
   * (The Pay request names that row as supersedeBookingId, being a new order
   * key; the server skips superseding the row it answers with.)
   */
  const quietBody = useMemo(() => {
    const rest: Record<string, unknown> = { ...body }
    delete rest.waiverAccepted
    return rest
  }, [body])

  // What this page has been issued so far: the intent to reuse, the request
  // on the wire, and the booking a POST for a changed order must supersede
  // (see intent-session.ts).
  const [session] = useState(() => createIntentSession<IntentResult>(awaitedPayment('tour'), { unheard: unheardOrders('tour') }))
  // The confirmation of a payment this tab never heard about, once the server says it went through.
  const [paidUrl, setPaidUrl] = useState<string | null>(null)
  const pricingKey = pricingKeyOf(body)
  useEffect(() => { setServerGift(null); setServerCoupon(null); setServerDue(null); setServerError(null) }, [pricingKey])
  // The order on the page right now, readable from a request that is still
  // on the wire when the guest changes it.
  const livePricingKey = useRef(pricingKey)
  useEffect(() => { livePricingKey.current = pricingKey }, [pricingKey])

  const runIntent = useCallback(async (payload: Record<string, unknown>): Promise<PostOutcome<IntentResult>> => {
    let data: unknown
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, attribution: getStoredAttribution() }),
      })
      data = await res.json()
    } catch {
      return { result: { error: PAYMENT_SERVICE_UNREACHABLE }, bookingId: null, reusable: false, lost: true }
    }
    // What the answer means is decided in one pure, tested place
    // (readCheckoutAnswer); this only applies it to the page.
    const answer = readCheckoutAnswer(data, { confirmPath: '/checkout/confirm', shownCents: amountCents, shownTotal: finalTotal, rewardOnPage: true })
    // An answer is about the order that was SENT. The quiet save can still be
    // on the wire when the guest applies a code or changes the party; its
    // answer then carried the old order's figures onto the new one (a coupon
    // chip reading "applied, −$0.00" and the full price on the Pay button
    // until Pay was tapped), and a refusal of the old order's code would have
    // dropped the new one. Only an answer for the order still on the page
    // changes the page.
    const current = pricingKeyOf(payload) === livePricingKey.current
    if (current) {
    if (answer.dropGift) setGiftCard(null)
    if (answer.dropCoupon) setCoupon(null)
    if (answer.codeError) setCodeError(answer.codeError)
    if (answer.untickReward) {
      // Another live checkout holds the reward, so the server will not
      // price this one with it. Take it off here too, which re-prices the
      // page, and say so beside the button with the new total. Nothing is
      // retried: the guest sees the higher figure and taps Pay themselves.
      setRewardApplied(false)
      setRewardConflict(true)
    }
    if (answer.giftAmount != null) setServerGift(answer.giftAmount)
    if (answer.couponDiscount != null) setServerCoupon(answer.couponDiscount)
    // The page showed a gift card covering everything, and it no longer
    // does. Say so before the card form appears under them.
    if (answer.giftShortfall) setServerError('Your gift card no longer covers the whole amount. The card form below is ready for the rest.')
    if (answer.amountDue != null) setServerDue(answer.amountDue)
    }
    const result = answer.result
    if ('clientSecret' in result) {
      // Priced and ready without the reward the server refused: the notice
      // has done its job.
      if (current) setRewardConflict(false)
      // Counted once the server has priced the cart and an intent exists,
      // keyed on the booking id so a retry cannot count twice.
      trackBeginCheckout({
        key: result.bookingId,
        value: result.amountDue,
        currency: 'USD',
        items: items.map((i) => ({ id: String(i.id), name: i.title, category: 'tour', price: tourPrice(i.pricing, i.travelers, zone), quantity: 1 })),
      })
    }
    return answer
  }, [items, finalTotal, amountCents, zone])

  /**
   * One request per distinct order, shared by whoever asks first, one POST
   * at a time, each naming the booking it replaces (intent-session.ts). The
   * key includes the waiver, so the tick invalidates an intent created by
   * the quiet save and the Pay request reaches the server carrying it.
   */
  const send = useCallback((payload: Record<string, unknown>, opts?: SendOptions): Promise<IntentResult> => session.send(payload, runIntent, opts), [session, runIntent])

  const createIntent = useCallback((opts?: SendOptions) => send(body, opts), [send, body])

  // Once per page load, and never once Pay has sent its own request: the
  // booking is made by then, and a save landing just after the payment left
  // an unpaid twin of a paid trip for the reminder emails to find.
  const autoSaved = useRef(false)
  /** The Pay tap's own request: from here the tab waits to hear how the payment ends (lib/unsettled-payment). */
  const payIntent = useCallback(async (opts?: SendOptions): Promise<IntentResult> => {
    autoSaved.current = true
    const res = await createIntent(opts)
    if ('clientSecret' in res) awaitPayment('tour', res.bookingId)
    if ('navigate' in res) paymentHeard('tour')
    return res
  }, [createIntent])
  const onPaid = useCallback(() => paymentHeard('tour'), [])
  useFreshAfterPaying()

  // ── Save quietly, once, so an abandoned checkout is visible and can be
  //    recovered. Deliberately narrow:
  //
  //    · ONCE per page load, not once per edit. Every distinct order is a
  //      distinct cart hash on the server, so re-firing on each change left a
  //      trail of pending rows and live PaymentIntents behind one guest, each
  //      of which the recovery cron would email about.
  //    · NEVER while a gift card is applied. A gift card is spent server-side:
  //      if it covers the whole total, /api/checkout marks the booking paid,
  //      debits the card and emails the operator. That must follow a tap on
  //      the button, never a pause after typing a phone number.
  //    · NEVER navigates. This request is unattended; moving the guest off a
  //      page they are still reading is not ours to do. ──
  const detailsComplete = hydrated && items.length > 0 && !pausedItem && !!pickup && !unsold && !spotRefusal && !!tripDate && (!minDate || tripDate >= minDate) && Object.keys(validateContact(form)).length === 0
  useEffect(() => {
    if (!detailsComplete || autoSaved.current || giftCard) return
    const timer = window.setTimeout(() => {
      if (autoSaved.current) return
      autoSaved.current = true
      void send(quietBody).then((res) => {
        // This tab's earlier payment went through. Said here, before a card
        // is typed a second time; the guest opens the confirmation themselves.
        if ('navigate' in res) setPaidUrl(res.navigate)
        // A server refusal worth seeing before they reach for a card; a
        // network blip is not, and a reward conflict has its own notice.
        if ('error' in res && !res.shownOnPage && res.error !== PAYMENT_SERVICE_UNREACHABLE) setServerError(res.error)
      })
    }, AUTO_SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [detailsComplete, giftCard, send, quietBody])

  // ── The gate before any payment attempt ──
  const validate = useCallback((): boolean => {
    if (pausedItem) {
      blocked(['paused'])
      setAnnouncement(pausedCheckoutLine(pausedItem.title))
      document.getElementById(`opc-remove-${pausedItem.id}`)?.focus()
      return false
    }
    if (isDayOverLimit()) { setLimitOpen(true); blocked(['dayLimit']); return false }
    const errs = tourRules({ contact: form, pickup, tripDate, waiverAccepted: waiver }, zoneRule, spotRule)
    // A half-filled date reads as empty, so the rule above calls it missing;
    // the half-filled message is the accurate one (same as on blur).
    if (errs.tripDate && (document.getElementById('opc-date') as HTMLInputElement | null)?.validity?.badInput) errs.tripDate = incompleteDateMessage('Trip date', 'date')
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
  }, [form, pickup, tripDate, waiver, zoneRule, spotRule, isDayOverLimit, blocked, step, pausedItem])

  /**
   * One field, two kinds of code. A coupon is tried first (it is what the
   * bio page hands out); a code no coupon knows is then tried as a gift card,
   * so cards sold before coupons existed keep working. Neither call reserves
   * anything: the server applies the code for real on the Pay tap.
   */
  async function applyCode() {
    const code = codeInput.trim()
    if (!code) return
    setCodeChecking(true); setCodeError(null)
    try {
      const res = await fetch('/api/coupons/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, email: form.email.trim(), amountCents: Math.round(afterReward * 100), bookingType: 'tour', marginCents }) })
      const data = await res.json()
      if (data.valid) { setCoupon({ code: data.code, kind: data.kind, value: Number(data.value) }); setCodeInput(''); return }
      if (res.status === 429 || (data.reason && data.reason !== 'not_found')) { setCodeError(data.message ?? 'That code could not be used.'); return }
      const g = await fetch('/api/gifts/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })
      const gd = await g.json()
      // A code shaped like a gift card gets the gift card's own answer (it
      // says when a held card frees up); anything else, the coupon's.
      if (!gd.valid) { setCodeError((normalizeGiftCode(code) ? gd.message : data.message) ?? gd.message ?? data.message ?? 'That code could not be used.'); return }
      setGiftCard({ code: gd.code, balanceCents: gd.balanceCents })
      setCodeInput('')
    } catch {
      setCodeError('Could not check that code. Please try again.')
    } finally { setCodeChecking(false) }
  }

  // ── Sticky bar (mobile): shows while the payment card is off screen ──
  const payCardRef = useRef<HTMLDivElement>(null)
  const [payInView, setPayInView] = useState(true)
  useEffect(() => {
    const el = payCardRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setPayInView(entry.isIntersecting), { rootMargin: '0px 0px -56px 0px', threshold: 0.05 })
    io.observe(el)
    return () => io.disconnect()
  }, [hydrated, items.length])

  const payRef = useRef<(() => void) | null>(null)
  const registerPay = useCallback((fn: (() => void) | null) => { payRef.current = fn }, [])

  const contactName = `${form.firstName.trim()} ${form.lastName.trim()}`.trim()
  // Rendered from the live total, so the figure is the one on the Pay
  // button under it, however the page re-prices after the reward comes off.
  const rewardNotice = rewardConflict && !rewardApplied
    ? `Your reward is already in use on another checkout, so this booking is priced without it. The total is now ${formatUsd(finalTotal)}.`
    : null
  const dateError = errors.tripDate ?? (dateTooSoon ? `Too soon. The earliest we can run this is ${formatDate(minDate)}.` : undefined)
  // What was booked, beside what it costs. A column that only repeats the
  // price reassures nobody.
  const summaryFacts = ([
    tripDate && !dateTooSoon ? { label: 'Date', value: formatDate(tripDate) } : null,
    { label: guests === 1 ? 'Guest' : 'Guests', value: String(guests) },
    pickup ? { label: 'Pickup', value: placeShown(pickup) } : null,
  ].filter(Boolean)) as { label: string; value: string }[]

  return (
    <div className="opc-wrap" style={{ minHeight: '100vh', paddingTop: 'var(--nav-h, 56px)', background: 'var(--bg-warm)' }}>
      <div style={{ borderBottom: '1px solid var(--border)', background: '#fff' }}>
        <div className="opc-topbar">
          <Link href="/explore" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, fontSize: 13, fontFamily: FONT, fontWeight: 500, color: 'var(--text-secondary)' }}>
            <ArrowLeft size={15} /> {t('Back')}
          </Link>
          <h1 style={{ fontFamily: FONT, fontWeight: 700, fontSize: 19, letterSpacing: '-0.01em' }}>{t('Checkout')}</h1>
          <span aria-hidden />
        </div>
      </div>

      <div role="alert" aria-live="assertive" className="visually-hidden">{announcement}</div>

      {!hydrated ? (
        <LoadingTrip />
      ) : items.length === 0 ? (
        <EmptyCart />
      ) : (
        <div className="opc-body">
          <div className="opc-form">
            {/* ── 1. Your trip ── */}
            <Card className="opc-pad">
              <SectionTitle step={1} title={t('Your trip')} sub={items.length > 1 ? `${items.length} tours on one day. Change anything here.` : 'Change anything here before you pay.'} />
              <div>
                {items.map((item) => (
                  <div key={item.id} style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '14px 0', borderBottom: '1px solid var(--border)' }}>
                    <div style={{ width: 64, height: 64, borderRadius: 'var(--r-md)', overflow: 'hidden', position: 'relative', flexShrink: 0 }}>
                      <Image src={item.image} alt="" fill sizes="64px" style={{ objectFit: 'cover' }} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontFamily: FONT, fontWeight: 700, fontSize: 15, lineHeight: 1.25, color: 'var(--text-primary)' }}>{t(item.title)}</p>
                      <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', marginTop: 3 }}>{placeLabel(item)}<br />{t(item.duration).replace(/ /g, '\u00a0')}</p>
                      {isTourPaused(item.id) ? (
                        <p id={`opc-paused-${item.id}`} style={{ fontFamily: FONT, fontSize: 14, fontWeight: 600, lineHeight: 1.4, color: '#b00020', marginTop: 6 }}>
                          {pausedCheckoutLine(item.title)}
                        </p>
                      ) : notSoldHere && isZonePriced(item.pricing) && !zoneSells(item.pricing, zone) ? (
                        // The guest has said where they are staying and this tour is not booked from
                        // there: say so on the line itself, beside its Remove.
                        <p id={`opc-unsold-${item.id}`} style={{ fontFamily: FONT, fontSize: 14, fontWeight: 600, lineHeight: 1.4, color: '#b00020', marginTop: 6 }}>
                          {zone ? `Not booked online from ${TOUR_ZONE_LABEL[zone]}.` : 'Not booked online from that pickup.'}
                        </p>
                      ) : isZonePriced(item.pricing) ? (
                        <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-secondary)', marginTop: 3 }}>
                          {shownZone && zoneSells(item.pricing, shownZone) ? `Priced for pickup in ${TOUR_ZONE_LABEL[shownZone]}` : 'Priced by where we pick you up'}
                        </p>
                      ) : null}
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                      <p className="opc-num" style={{ fontFamily: FONT, fontWeight: 700, fontSize: 15, whiteSpace: 'nowrap' }}>
                        {zoneSells(item.pricing, shownZone) ? null : <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--text-tertiary)' }}>{t('From')} </span>}
                        {formatUsd(tourPrice(item.pricing, item.travelers, shownZone))}
                      </p>
                      <button type="button" id={`opc-remove-${item.id}`} onClick={() => removeItem(item.id)} aria-label={`Remove ${item.title}`} aria-describedby={isTourPaused(item.id) ? `opc-paused-${item.id}` : notSoldHere && isZonePriced(item.pricing) && !zoneSells(item.pricing, zone) ? `opc-unsold-${item.id}` : undefined} style={{ background: 'none', border: 'none', padding: '12px 0 4px', fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', textDecoration: 'underline', cursor: 'pointer', minHeight: 44, minWidth: 44 }}>{t('Remove')}</button>
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <div className="opc-row">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <Users size={18} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                    <div>
                      <span style={{ display: 'block', fontFamily: FONT, fontSize: 15, fontWeight: 600 }}>{t('Guests')}</span>
                      <span style={{ display: 'block', fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)' }}>{items.length > 1 ? 'Applies to every tour' : guestsNote(items[0], guests)}</span>
                    </div>
                  </div>
                  <Stepper value={guests} min={1} max={12} onChange={setGuests} label="Guests" />
                </div>

                {/* Wraps so the error can take a full-width line under the row,
                    like every other field's, instead of squeezing into the
                    label column beside the 168px input (five lines at 390).
                    The "From <date>" hint stays, since it is the fix. */}
                <div className="opc-row" data-field="tripDate" style={{ flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <CalendarDays size={18} color={dateError ? '#b00020' : 'var(--text-secondary)'} style={{ flexShrink: 0 }} />
                    <div>
                      <label htmlFor="opc-date" style={{ display: 'block', fontFamily: FONT, fontSize: 15, fontWeight: 600, color: dateError ? '#b00020' : undefined }}>{t('Trip date')}</label>
                      <span id="opc-date-hint" style={{ display: 'block', fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)' }}>{minDate ? `Check this is your day. The earliest is ${formatDate(minDate)}.` : 'One day, every tour on it'}</span>
                      <span id="opc-date-format" className="visually-hidden">{DATE_VALUE_FORMAT}</span>
                    </div>
                  </div>
                  <input id="opc-date" type="date" className="field-input" value={tripDate} min={minDate} onChange={(e) => setDate(e.target.value)}
                    // Some parts filled and some not reads as an empty value
                    // with no message at all; say which field and what is missing.
                    onBlur={(e) => { if (e.currentTarget.validity?.badInput) setErrors((er) => ({ ...er, tripDate: incompleteDateMessage('Trip date', 'date') })) }}
                    aria-invalid={dateError ? true : undefined} aria-describedby={dateError ? 'opc-date-error opc-date-hint opc-date-format' : 'opc-date-hint opc-date-format'}
                    style={{ width: 168, height: 48, fontSize: 16, flexShrink: 0, background: '#fff', borderColor: dateError ? 'rgba(176,0,32,0.55)' : undefined }} />
                  {dateError && <p id="opc-date-error" style={{ flexBasis: '100%', fontFamily: FONT, fontSize: 13, lineHeight: 1.4, color: '#b00020', marginTop: -4 }}>{dateError}</p>}
                </div>

                <div style={{ padding: '14px 0 16px' }}>
                  <SelectField id="opc-pickup" fieldKey="pickup" label="Where we pick you up" value={otherMode ? OTHER_PLACE : pickup || ''} onChange={choosePlace} error={errors.pickup ?? (spotRule?.key === 'pickup' ? spotRule.message : undefined) ?? (hasZoned && !needsArea && unsold && pickup ? liveErrors.pickup : undefined)}
                    hint={pickup && pickup !== OTHER_PLACE ? PICKUP_PLACES.find((p) => p.name === pickup)?.address ?? 'We bring you back to the same place.' : placeHint}>
                    <option value="">{t(airportOpen && portOpen ? 'Choose hotel, airport or port' : airportOpen || portOpen ? 'Choose where we pick you up' : 'Choose your hotel or villa')}</option>
                    {/* Where the guest said they are staying (lib/stay-area), or the
                        area of the place chosen: every hotel we know there first,
                        A to Z, so theirs is a tap and not a typed "Other". */}
                    {listArea ? (
                      <optgroup label={`In ${TOUR_ZONE_LABEL[listArea]}`}>
                        {areaList.filter(offered).map((name) => <option key={name} value={name}>{name}</option>)}
                        <option value={OTHER_PLACE}>{onlyZone() ? OTHER_PLACE_LABEL : `${OTHER_PLACE_LABEL} in ${AREA_TOWN[listArea]}`}</option>
                      </optgroup>
                    ) : null}
                    {/* Only with something under it: every place this site picks up from is in its one area, so with the
                        area known the group held nothing and showed an empty "Everywhere else" heading (Dec 12 2026). */}
                    {(() => {
                      const rest = [
                        ...PICKUP_PLACES.filter((p) => p.kind === 'airport' && offered(p.name) && !inAreaList(p.name)),
                        ...(listArea ? PICKUP_PLACES.filter((p) => p.kind !== 'airport' && offered(p.name) && !inAreaList(p.name)) : []),
                      ]
                      return rest.length ? (
                        <optgroup label={listArea ? 'Everywhere else' : 'Airport'}>
                          {rest.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                        </optgroup>
                      ) : null
                    })()}
                    {listArea ? null : (
                      <>
                        <optgroup label="Hotels and resorts">
                          {PICKUP_PLACES.filter((p) => !p.kind).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                          <option value={OTHER_PLACE}>{OTHER_PLACE_LABEL}</option>
                        </optgroup>
                        {PICKUP_PLACES.some((p) => p.kind === 'cruise' && offered(p.name)) ? (
                          <optgroup label="Cruise port">
                            {PICKUP_PLACES.filter((p) => p.kind === 'cruise' && offered(p.name)).map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
                          </optgroup>
                        ) : null}
                      </>
                    )}
                  </SelectField>
                  {/* Asked for right here. The name used to go in the note box,
                      a whole section further down, so "Other" read as "we do
                      not serve your hotel" and the order summary printed
                      "Pickup: Other hotel or vill…". */}
                  {otherMode ? (
                    <div style={{ marginTop: 12 }}>
                      {/* 200 is where the server cuts a pickup (app/api/checkout). */}
                      <TextField id="opc-pickup-name" fieldKey="pickupName" label="Hotel or villa name" value={otherName} error={errors.pickupName}
                        onChange={typeOtherName} onBlur={() => leave('pickupName', otherName)} maxLength={200}
                        autoComplete="off" placeholder="e.g. the villa or Airbnb name"
                        hint="So your driver finds you. Add the area for a villa or a private home." />
                    </div>
                  ) : null}
                  {/* Only when a tour in the cart is priced by where we pick
                      the guest up and no list knows the place: the area is
                      what the price is set from. */}
                  {needsArea ? (
                    <div style={{ marginTop: 12 }}>
                      <SelectField id="opc-pickup-area" fieldKey="pickupArea" label="Which area is it in?" value={pickupArea} onChange={chooseArea}
                        error={errors.pickupArea ?? (pickupArea === ELSEWHERE ? liveErrors.pickupArea : undefined)}
                        hint={`${zonedItems.map((i) => t(i.title)).join(' and ')} ${zonedItems.length > 1 ? 'are' : 'is'} priced by where we pick you up.`}>
                        <option value="">Choose the area</option>
                        {TOUR_ZONES.map((z) => <option key={z} value={z}>{TOUR_ZONE_LABEL[z]}</option>)}
                        <option value={ELSEWHERE}>Another island of {COUNTRY}</option>
                      </SelectField>
                    </div>
                  ) : null}
                  <p style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 12, fontFamily: FONT, fontSize: 13, lineHeight: 1.5, color: 'var(--text-tertiary)' }}>
                    <MapPin size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>We set your pickup time around the tour and confirm it with you before the day.</span>
                  </p>
                </div>

                <div id="opc-day-more" style={{ scrollMarginTop: 16 }}>
                <Disclosure summary="Add more to your day" detail={stops.length ? `${stops.length} food stop${stops.length === 1 ? '' : 's'} added` : EATS.length ? 'A second tour or a free food stop, in driving order' : 'A second tour on the same day, in driving order'} open={dayOpen} onToggle={() => setDayOpen((o) => !o)}>
                  <div style={{ paddingTop: 4 }}>
                    <TripTimeBar compact hideHeading />
                    <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                      <DayFlow compact />
                    </div>
                    <Link href="/explore" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, marginTop: 8, fontFamily: FONT, fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
                      Browse more tours<Arrow />
                    </Link>
                  </div>
                </Disclosure>
                </div>
              </div>
            </Card>

            {/* ── 2. Your details ── */}
            <Card className="opc-pad">
              <SectionTitle step={2} title={t('Your details')} sub="For your confirmation, and so your driver can reach you on the day." />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="opc-grid-2">
                  <TextField id="opc-first" fieldKey="firstName" label="First name" value={form.firstName} onChange={setField('firstName')} error={errors.firstName} autoComplete="given-name" placeholder="First name" />
                  <TextField id="opc-last" fieldKey="lastName" label="Last name" value={form.lastName} onChange={setField('lastName')} error={errors.lastName} autoComplete="family-name" placeholder="Last name" />
                </div>
                <TextField id="opc-email" fieldKey="email" label="Email" type="email" inputMode="email" value={form.email} onChange={setField('email')} onBlur={() => leave('email', form.email)} error={errors.email} autoComplete="email" placeholder="you@email.com" hint="Your confirmation and trip details go here." />
                <TextField id="opc-phone" fieldKey="phone" label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={setField('phone')} onBlur={() => leave('phone', form.phone)} error={errors.phone} autoComplete="tel" placeholder="+1 (555) 000-0000" hint="WhatsApp works. We use it to reach you about your trip." />
              </div>
              {/* Shown, not hidden behind a disclosure. A dietary need or a
                  mobility question is only ever mentioned when the box is
                  already in front of someone. */}
              <div style={{ marginTop: 18 }}>
                <label htmlFor="opc-note" style={{ display: 'block', fontFamily: FONT, fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Anything we should know? <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>Optional</span>
                </label>
                <textarea id="opc-note" className="field-input" rows={3} value={form.specialRequests} onChange={(e) => setField('specialRequests')(e.target.value)}
                  placeholder="Your ship and its all-aboard time, a child seat, a birthday, anything that would make the day easier"
                  style={{ fontSize: 16, minHeight: 88, padding: 12, background: '#fff', width: '100%', resize: 'vertical', borderColor: 'rgba(23,22,20,0.16)' }} />
              </div>
            </Card>

            {/* Mobile: the summary sits between the details and payment so the
                gift card and total are reachable without leaving the flow. */}
            <div className="opc-mobile-only">
              <OrderSummary items={items} zone={shownZone} priceIsFrom={priceIsFrom} formatUsd={formatUsd} t={t} availableReward={availableReward} rewardApplied={rewardApplied} setRewardApplied={chooseReward} rewardDiscount={rewardDiscount}
                giftCard={giftCard} giftPreview={giftPreview} coupon={coupon} couponPreview={couponPreview} codeInput={codeInput} setCodeInput={setCodeInput} codeChecking={codeChecking} codeError={codeError} applyCode={applyCode}
                removeGift={() => { setGiftCard(null); setCodeError(null) }} removeCoupon={() => { setCoupon(null); setCodeError(null) }} finalTotal={finalTotal} openPolicy={() => setLegal('cancellation')} facts={summaryFacts} />
            </div>

            {/* ── 3. Payment ── */}
            <div ref={payCardRef}>
              <Card className="opc-pad opc-card-pay">
                <SectionTitle step={3} title={t('Payment')} sub={paidUrl ? 'Already paid.' : pausedItem ? pausedCheckoutLine(pausedItem.title) : notSoldHere ? unsoldLine ?? '' : priceIsFrom ? 'Your total is set once you choose where we pick you up. Nothing is charged until you press the button below.' : amountCents >= 50 ? `${formatUsd(finalTotal)} today. Nothing is charged until you press the button below.` : 'Nothing to charge today.'} />
                {paidUrl ? <PaidAlready href={paidUrl} /> : <DeferredPaymentPanel
                  amountCents={amountCents}
                  returnUrl="/checkout/confirm"
                  // Until the pickup sets a price by area, the button names no amount.
                  payLabel={priceIsFrom ? 'Pay' : amountCents >= 50 ? `Pay ${formatUsd(finalTotal)}` : 'Complete booking'}
                  validate={validate}
                  createIntent={payIntent}
                  onPaid={onPaid}
                  registerPay={registerPay}
                  billing={{ name: contactName || undefined, email: form.email.trim() || undefined, phone: form.phone.trim() || undefined }}
                  purchaseMatch={{ email: form.email, phone: form.phone, firstName: form.firstName, lastName: form.lastName }}
                  externalError={serverError ?? rewardNotice}
                  onAmountResolved={(usd) => setServerDue(usd)}
                  footer={<><Reassurance lines={['Stripe takes the payment. We never see your card number.', 'We confirm your pickup time with you before the day.']} /><AskFirst place="tour_checkout" context={askContext} /></>}
                >
                  <div data-field="waiver" style={{ marginTop: 18 }}>
                    {/* The box is 20px, sized to the 13px sentence beside it rather
                        than to a 24px target rule: the LABEL is the target here, and
                        it spans the whole sentence, which is far larger than 24px in
                        both directions. A 24px box next to 13px text read as a
                        checkbox that had wandered in from another form. */}
                    {/* A native checkbox, named by its label and marked required,
                        so a keyboard, a screen reader and a browsing agent all
                        find it by its words and know Pay needs it ticked. */}
                    <label htmlFor="opc-waiver" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', padding: '6px 0' }}>
                      <input id="opc-waiver" name="waiver" type="checkbox" checked={waiver} aria-required="true"
                        onChange={(e) => { setWaiver(e.target.checked); if (errors.waiver) setErrors((er) => { const n = { ...er }; delete n.waiver; return n }) }}
                        aria-invalid={errors.waiver ? true : undefined} aria-describedby={errors.waiver ? 'opc-waiver-error' : undefined}
                        style={{ width: 20, height: 20, marginTop: 1, flexShrink: 0, accentColor: 'var(--accent)' }} />
                      <span style={{ fontFamily: FONT, fontSize: 13, lineHeight: 1.6, color: errors.waiver ? '#b00020' : 'var(--text-secondary)' }}>
                        I accept the <LinkButton onClick={() => setLegal('waiver')}>Activity Waiver</LinkButton>, the <LinkButton onClick={() => setLegal('terms')}>Terms</LinkButton> and the <LinkButton onClick={() => setLegal('cancellation')}>Cancellation Policy</LinkButton>.
                      </span>
                    </label>
                    {errors.waiver && <p id="opc-waiver-error" style={{ fontFamily: FONT, fontSize: 13, color: '#b00020', marginTop: 2, paddingLeft: 30 }}>{errors.waiver}</p>}
                  </div>
                </DeferredPaymentPanel>}
              </Card>
            </div>
          </div>

          <aside className="opc-rail" aria-label="Order summary">
            <OrderSummary items={items} zone={shownZone} priceIsFrom={priceIsFrom} formatUsd={formatUsd} t={t} availableReward={availableReward} rewardApplied={rewardApplied} setRewardApplied={chooseReward} rewardDiscount={rewardDiscount}
              giftCard={giftCard} giftPreview={giftPreview} coupon={coupon} couponPreview={couponPreview} codeInput={codeInput} setCodeInput={setCodeInput} codeChecking={codeChecking} codeError={codeError} applyCode={applyCode}
              removeGift={() => { setGiftCard(null); setCodeError(null) }} removeCoupon={() => { setCoupon(null); setCodeError(null) }} finalTotal={finalTotal} openPolicy={() => setLegal('cancellation')} facts={summaryFacts} />
          </aside>
        </div>
      )}

      {hydrated && items.length > 0 && (
        <div className="opc-sticky" data-visible={!payInView} aria-hidden={payInView}>
          <div>
            <span className="opc-sticky-label">{t('Total')}</span>
            <span className="opc-sticky-total opc-num">{priceIsFrom ? `${t('From')} ` : ''}{formatUsd(finalTotal)}</span>
          </div>
          <button type="button" className="btn-primary" tabIndex={payInView ? -1 : 0}
            onClick={() => {
              // This bar shows only while the payment card is off screen, and
              // the waiver box lives in that card. Running the whole Pay check
              // here met a guest with a complete form with a red waiver error
              // on a box they had not seen yet (and counted it as a blocked
              // Pay). Check everything BUT the waiver; the Pay button checks it.
              const missing = tourRules({ contact: form, pickup, tripDate, waiverAccepted: true }, zoneRule, spotRule)
              if (isDayOverLimit() || Object.keys(missing).length) { validate(); return }
              payCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}>
            Continue to payment
          </button>
        </div>
      )}

      {legal === 'waiver' && <LegalModal kind="waiver" onClose={() => setLegal(null)} />}
      {legal === 'terms' && <LegalModal kind="terms" onClose={() => setLegal(null)} />}
      {legal === 'cancellation' && <LegalModal kind="terms" answer="cancellation" onClose={() => setLegal(null)} />}
      {limitOpen && (
        <DailyLimitModal
          days={dayTimesByDate()}
          // The tours and the drives between them fit, and only the free food
          // stops tip the day over: say so, and show the stops, rather than
          // ask for a tour to go.
          stopsOnly={stops.length > 0 && Array.from(daysOf(items, []).values())
            .every((day) => dayTime(day.items).total <= DAY_LIMIT_MIN)}
          onShowStops={() => {
            setLimitOpen(false)
            setDayOpen(true)
            requestAnimationFrame(() => document.getElementById('opc-day-more')?.scrollIntoView({ block: 'start' }))
          }}
          onClose={() => setLimitOpen(false)}
        />
      )}
    </div>
  )
}

/* ── Pieces ─────────────────────────────────────────────────────────────── */

function LoadingTrip() {
  return (
    <div className="opc-body" aria-busy="true" aria-live="polite">
      <div className="opc-form">
        <Card style={{ padding: 18, minHeight: 220 }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <div className="opc-shimmer" style={{ width: 64, height: 64, borderRadius: 12 }} />
            <div style={{ flex: 1 }}>
              <div className="opc-shimmer" style={{ height: 16, width: '60%', borderRadius: 6 }} />
              <div className="opc-shimmer" style={{ height: 12, width: '40%', borderRadius: 6, marginTop: 8 }} />
            </div>
          </div>
          <div className="opc-shimmer" style={{ height: 48, borderRadius: 12, marginTop: 22 }} />
          <div className="opc-shimmer" style={{ height: 48, borderRadius: 12, marginTop: 12 }} />
          <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', marginTop: 16 }}>Loading your trip…</p>
        </Card>
      </div>
      <aside className="opc-rail"><Card style={{ padding: 18, minHeight: 160 }}><div className="opc-shimmer" style={{ height: 16, width: '50%', borderRadius: 6 }} /></Card></aside>
    </div>
  )
}

function EmptyCart() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', padding: '48px 24px', textAlign: 'center' }}>
      <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
        <ShoppingBag size={24} color="var(--text-tertiary)" />
      </div>
      <h2 style={{ fontSize: 20, fontFamily: FONT, fontWeight: 700, marginBottom: 8 }}>Nothing in your trip yet</h2>
      <p style={{ fontSize: 15, color: 'var(--text-tertiary)', fontFamily: FONT, marginBottom: 24, maxWidth: 300 }}>Pick a tour and it lands here, ready to book.{'\u00A0'}🇧🇸</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Link href="/explore" className="btn-primary" style={{ height: 46, padding: '0 28px', fontSize: 15, display: 'inline-flex', alignItems: 'center' }}>Browse tours</Link>
        <Link href="/transfers" className="btn-outline" style={{ height: 46, padding: '0 24px', fontSize: 15, display: 'inline-flex', alignItems: 'center' }}>Book an airport transfer</Link>
      </div>
    </div>
  )
}

function OrderSummary(p: {
  items: ReturnType<typeof useCartStore.getState>['items']
  formatUsd: (n: number) => string
  t: (k: string) => string
  availableReward: { percent: number; code: string } | null
  rewardApplied: boolean
  setRewardApplied: (b: boolean) => void
  rewardDiscount: number
  giftCard: { code: string; balanceCents: number } | null
  giftPreview: number
  coupon: { code: string; kind: 'percent' | 'fixed'; value: number } | null
  couponPreview: number
  codeInput: string
  setCodeInput: (v: string) => void
  codeChecking: boolean
  codeError: string | null
  applyCode: () => void
  removeGift: () => void
  removeCoupon: () => void
  finalTotal: number
  /** The pickup zone tours priced by area are quoted from (null until known). */
  zone: TourZone | null
  /** A tour priced by area cannot be priced yet, so the total is a "from". */
  priceIsFrom: boolean
  openPolicy: () => void
  facts: { label: string; value: string }[]
}) {
  const { items, formatUsd, t } = p
  // The field is always open. Under an applied coupon it closes into a chip
  // and this reopens it for a gift card.
  const [moreOpen, setMoreOpen] = useState(false)
  return (
    <Card>
      <div className="opc-pad-x" style={{ paddingTop: 20, paddingBottom: 4 }}>
        {/* The eyebrow IS the section heading. Styling it small and letterspaced
            is a visual choice; leaving the tour title as the only h2 would tell
            a screen reader this region is called by one tour's name. */}
        <h2 className="opc-eyebrow" style={{ marginBottom: 10 }}>{t('Order Summary')}</h2>
        {items[0] && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 14 }}>
            <div style={{ width: 52, height: 52, borderRadius: 12, overflow: 'hidden', position: 'relative', flexShrink: 0 }}>
              <Image src={items[0].image} alt="" fill sizes="52px" style={{ objectFit: 'cover' }} />
            </div>
            <p style={{ fontFamily: FONT, fontWeight: 700, fontSize: 15, lineHeight: 1.3, letterSpacing: '-0.01em' }}>
              {items.length > 1 ? `${items.length} tours in ${HOME_CITY}` : t(items[0].title)}
            </p>
          </div>
        )}
        {p.facts.length > 0 && (
          <ul style={{ listStyle: 'none', margin: '2px 0 6px', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {p.facts.map((f) => (
              <li key={f.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)' }}>
                <span>{f.label}</span>
                <span style={{ color: 'var(--text-primary)', fontWeight: 600, textAlign: 'right', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.value}</span>
              </li>
            ))}
          </ul>
        )}
        {/* The receipt already names the tour and lists the date, party and
            pickup above. Repeating the same line under them was the summary
            saying everything twice; line items earn their place only when
            there is more than one thing to tell apart. */}
        {items.length > 1 && items.map((item) => (
          <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--border)', fontFamily: FONT }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t(item.title)}</p>
              <p style={{ fontSize: 13, color: 'var(--text-tertiary)', marginTop: 2 }}>
                {/* "one price" is only true of a flat group rate inside its
                    tier. A per-person tour that happens not to divide evenly
                    (2 guests at $127.50) has no per-head figure to show, but
                    it is still not one price for the party. */}
                {(() => {
                  const per = perTravelerPrice(item.pricing, item.travelers, p.zone)
                  const guests = `${item.travelers} ${item.travelers === 1 ? t('guest') : t('guests')}`
                  if (per !== null) return `${item.travelers} × ${formatUsd(per)}`
                  return item.pricing.mode === 'group' && item.travelers <= item.pricing.tierMax && !item.pricing.perPersonAddon ? `${guests} · one price` : guests
                })()}
                {item.date ? ` · ${formatDate(item.date)}` : ''}
              </p>
            </div>
            <span className="opc-num" style={{ fontSize: 13, fontWeight: 700, flexShrink: 0 }}>{zoneSells(item.pricing, p.zone) ? '' : `${t('From')} `}{formatUsd(tourPrice(item.pricing, item.travelers, p.zone))}</span>
          </div>
        ))}
      </div>

      <div className="opc-pad-x" style={{ paddingTop: 14, paddingBottom: 18, background: 'var(--bg-warm)', borderTop: '1px solid var(--border)', borderRadius: '0 0 var(--r-xl) var(--r-xl)' }}>
        {p.availableReward && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', margin: '6px 0 4px', borderRadius: 12, border: '1px solid rgba(0, 119, 139, 0.22)', background: 'var(--gold-dim)' }}>
            <div style={{ width: 30, height: 30, borderRadius: '50%', background: 'var(--accent)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Award size={15} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontFamily: FONT, fontWeight: 700, fontSize: 13 }}>{p.availableReward.percent}% {BRAND} reward</p>
              <p style={{ fontFamily: FONT, fontSize: 13, color: 'var(--text-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.availableReward.code}</p>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: FONT, fontSize: 13, fontWeight: 600, minHeight: 44, cursor: 'pointer' }}>
              <input type="checkbox" checked={p.rewardApplied} onChange={(e) => p.setRewardApplied(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--accent)' }} /> Apply
            </label>
          </div>
        )}
        {p.rewardApplied && p.availableReward && p.rewardDiscount > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 13, fontFamily: FONT, fontWeight: 600, color: 'var(--emerald)' }}>
            <span>Reward discount</span><span>−{formatUsd(p.rewardDiscount)}</span>
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <CodeField coupon={p.coupon} couponPreview={p.couponPreview} giftCard={p.giftCard} giftPreview={p.giftPreview}
            codeInput={p.codeInput} setCodeInput={p.setCodeInput} codeChecking={p.codeChecking} codeError={p.codeError} applyCode={p.applyCode}
            removeCoupon={p.removeCoupon} removeGift={p.removeGift} formatUsd={formatUsd} moreOpen={moreOpen} setMoreOpen={setMoreOpen} />
        </div>

        <div className="opc-num" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontFamily: FONT, fontWeight: 700, fontSize: 20, marginTop: 10, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <span>{t('Total')}</span><span>{p.priceIsFrom ? `${t('From')} ` : ''}{formatUsd(p.finalTotal)}</span>
        </div>
        <p style={{ marginTop: 8, fontSize: 13, lineHeight: 1.5, color: 'var(--text-tertiary)', fontFamily: FONT }}>
          Pickup and drop-off included. Entry fees and meals are paid on the day. <LinkButton onClick={p.openPolicy}>Cancellation policy</LinkButton>
        </p>
      </div>
    </Card>
  )
}

function DailyLimitModal({ days, stopsOnly = false, onShowStops, onClose }: { days: Record<string, DayTime>; stopsOnly?: boolean; onShowStops?: () => void; onClose: () => void }) {
  const overDays = Object.entries(days).filter(([, t]) => t.total > DAY_LIMIT_MIN).sort((a, b) => b[1].total - a[1].total)
  const panelRef = useRef<HTMLDivElement>(null)
  useFocusTrap(panelRef, onClose)
  return (
    <div onClick={onClose} role="dialog" aria-modal="true" aria-label="Day is over the hour limit"
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(8,8,10,0.72)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div ref={panelRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 440, background: '#fff', border: '1px solid rgba(0, 119, 139, 0.18)', borderRadius: 'var(--r-xl)', boxShadow: '0 24px 72px rgba(0,0,0,0.25)', padding: '28px 26px 24px', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto' }}>
        <h3 style={{ fontFamily: FONT, fontWeight: 700, fontSize: 22, letterSpacing: '-0.02em', marginBottom: 8, lineHeight: 1.2 }}>{stopsOnly ? 'One food stop too many' : 'Let’s build two perfect days'}</h3>
        <p style={{ fontFamily: FONT, fontSize: 15, lineHeight: 1.55, color: 'var(--text-secondary)', marginBottom: 20 }}>
          {stopsOnly
            ? `Your tours and the drives between them fit in the day, but the free food stops take it past ${DAILY_HOUR_LIMIT} hours. Remove a food stop to continue.`
            : `A day tops out at ${DAILY_HOUR_LIMIT} hours, drives between tours included, so every experience lands with full energy, and one checkout books one day. Remove an experience to continue, then book the rest as a second day.`}
        </p>
        {overDays.length > 0 && (
          <div style={{ padding: '14px 16px', borderRadius: 'var(--r-md)', background: 'var(--bg-warm)', border: '1px solid rgba(0, 119, 139, 0.14)', marginBottom: 22 }}>
            {overDays.map(([date, t]) => (
              <div key={date} style={{ padding: '4px 0', fontFamily: FONT, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span>{date === 'unset' ? 'Unassigned day' : formatDate(date)}</span>
                  <span style={{ fontWeight: 700, color: '#B3261E', whiteSpace: 'nowrap' }}>{formatDayTime(t.total)} / {DAILY_HOUR_LIMIT} hrs</span>
                </div>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--text-tertiary)' }}>{dayParts(t)}</p>
              </div>
            ))}
          </div>
        )}
        <button type="button" onClick={stopsOnly && onShowStops ? onShowStops : onClose} className="btn-primary" style={{ width: '100%', height: 48, fontSize: 15, fontFamily: FONT, fontWeight: 700 }}>{stopsOnly ? 'Show my food stops' : 'Adjust my trip'}</button>
      </div>
    </div>
  )
}
