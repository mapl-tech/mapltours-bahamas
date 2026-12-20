import { BRAND, CONTACT_EMAIL } from './region'

/**
 * A booking's travel party: the people a booker adds AFTER paying, on the
 * confirmation page or from the link in their confirmation email, so each
 * gets their own copy of that trip's emails.
 *
 * What a party member gets: the confirmation, and for a ride the driver's
 * details before pickup, any driver change, and a cancellation; then, the day
 * after the trip, one request for a review, as the booker gets.
 * Never a trip tip, reminder or anything for advertising: the booker typed
 * their address, they never agreed to anything themselves. Never CC: each
 * person gets their own email, so nobody sees anyone else's address.
 *
 * Pure, with nothing but constants imported, so the confirmation page's form
 * can check an address with the same rule the server stores it by. Storage and
 * sends live
 * in lib/travel-party-server.ts; the table is migration 042.
 */

import type { DriverUpdateProps } from '@/emails/DriverUpdate'

/** The page the booker's confirmation email links to. */
export const TRAVEL_PARTY_PATH = '/travel-party'

/** Nobody adds more than this many, whatever the party size. */
export const PARTY_MAX = 12

/** The checkout's own address rule (lib/checkout-form EMAIL_RE), kept here so this module stays light for the browser. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The address as it is stored (trimmed, lower case), or null when it is not one. Matches migration 042's check. */
export function partyEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const e = raw.trim().toLowerCase()
  if (e.length < 6 || e.length > 254 || !EMAIL_SHAPE.test(e)) return null
  return e
}

interface SizedItem {
  item_type?: string | null
  passengers?: number | null
  travelers?: number | null
}

/**
 * How many people a booking may add: its party size, at least one and at most
 * PARTY_MAX. The whole party, not one fewer, because the person who booked is
 * not always one of the travellers (a trip booked for parents).
 */
export function partyCap(items: SizedItem[] | null | undefined): number {
  let size = 0
  for (const i of items ?? []) {
    const n = Number(i.item_type === 'transfer' ? (i.passengers ?? i.travelers) : (i.travelers ?? i.passengers))
    if (Number.isFinite(n) && n > size) size = Math.floor(n)
  }
  return Math.max(1, Math.min(PARTY_MAX, size))
}

/** What the server answered about one address. */
export type PartyAddResult = 'added' | 'exists' | 'stopped' | 'full' | 'own' | 'not_paid'

/** One person on the booker's list, as the confirmation page shows them. */
export interface PartyMemberView {
  email: string
  /** Their copy of the confirmation went. */
  sent: boolean
  /** They stopped these emails themselves; nothing more goes to them. */
  stopped: boolean
}

/*
 * The check before anyone is added (the owner's rule, for safety). The link in
 * a confirmation email is forwarded, copied to the office and kept in browsers,
 * so holding it is not enough: the person also types the booking number and
 * then the email it was booked with, and sees nothing about the booking until
 * both match (app/api/travel-party/verify).
 */

/** A booking's reference as every page and email prints it. */
export function bookingRef(bookingId: string): string {
  return `MAPL-${bookingId.slice(0, 8).toUpperCase()}`
}

/**
 * The 8 characters after MAPL- in what a guest typed as their booking number,
 * or null. Forgives what copying from an email or typing on a phone does: any
 * case, spaces, dashes, a leading # or words before it ("Booking: MAPL-..."),
 * the MAPL- prefix or its absence, and the letters O, I and L for the digits
 * 0 and 1. A reference is 0-9 and A-F only, so no real one is ever changed by
 * that, and MAPL can never be part of one.
 */
export function refCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null
  let s = raw.toUpperCase().replace(/[^0-9A-Z]/g, '')
  const at = s.indexOf('MAPL')
  if (at >= 0) s = s.slice(at + 4)
  s = s.replace(/O/g, '0').replace(/[IL]/g, '1')
  return /^[0-9A-F]{8}$/.test(s) ? s : null
}

/**
 * What the booking number field shows while a guest types or pastes, the
 * field printing "MAPL-" in front of it: capitals, letters and digits only,
 * and once anything follows a typed or pasted MAPL (or "Booking: MAPL-..."),
 * only what follows it; O, I and L read as 0 and 1; at most 8 characters. A
 * lone "MAPL" is left as typed until the next character, so it never seems
 * to vanish mid-word. refCode still decides on submit.
 */
export function tidyRefInput(raw: string): string {
  let s = raw.toUpperCase().replace(/[^0-9A-Z]/g, '')
  const at = s.indexOf('MAPL')
  if (at >= 0 && s.length > at + 4) s = s.slice(at + 4)
  else if (at >= 0) return s.slice(0, 12)
  return s.replace(/O/g, '0').replace(/[IL]/g, '1').slice(0, 8)
}

/** What the person sees once the booking number and email match: enough to recognise the trip, never money or contact details. */
export interface PartyUnlockedView {
  ref: string
  kind: 'transfer' | 'tour'
  cap: number
  lines: string[]
  members: PartyMemberView[]
}

/** Every sentence the booker can see about an address, shared by the form and the server so they never disagree. */
export const PARTY_COPY = {
  invalid: 'Check the address. It should look like name@example.com.',
  own: 'That is your own address, and you already get every email.',
  exists: 'Already added.',
  stopped: 'This person stopped our emails about this trip, so we cannot add them again.',
  full: (cap: number) => `You have added ${cap} ${cap === 1 ? 'person' : 'people'}, the most for this booking. Remove someone to add another.`,
  notPaid: 'Your payment is still being confirmed. Try again in a minute.',
  notAllowed: 'Open this page from the link in your confirmation email to add people.',
  busy: 'Too many tries at once. Wait a minute and try again.',
  failed: 'That did not save. Try again.',
  added: (email: string) => `Sent the trip details to ${email}.`,
  addedNotSent: (email: string) => `Added ${email}, but the email did not go yet. Tap Send again.`,
  removed: (email: string) => `Removed ${email}. They will not get any more emails about this trip.`,
  // The check before anyone is added. The refusal is one sentence whichever
  // of the two was wrong, so nobody can find out which booking numbers exist.
  gateIntro: 'To keep your trip private, enter your booking number and the email you booked with.',
  refLabel: 'Booking number',
  // The field prints "MAPL-" itself: the guest types the 8 characters after it.
  refHint: 'The 8 letters and numbers after MAPL-, in your confirmation email.',
  stepsLabel: 'Two steps',
  // /travel-party's card has no visible head (the page's h1 names it): these name it for heading navigation, by step.
  sectionLocked: 'Confirm your booking',
  sectionOpen: 'Add the people traveling with you',
  // Short enough to stay on one line in a phone's card (two columns of about 118px of text at 360px).
  stepConfirm: 'Confirm booking',
  stepAdd: 'Add travelers',
  gateEmailLabel: 'Email you booked with',
  gateButton: 'Open my travel party',
  gateBusy: 'Checking your booking…',
  // The way out of a dead end, where the decision is made; the address follows it as a link.
  gateHelp: 'Booked with a different email, or can’t find the number? Write to',
  refMissing: 'Enter your booking number. It starts with MAPL-.',
  refInvalid: 'Check the booking number. It is MAPL- and then 8 letters and numbers.',
  gateEmailMissing: 'Enter the email you booked with.',
  gateEmailInvalid: 'Check the email. It should look like name@example.com.',
  mismatch: 'That booking number and email do not match. Check both in your confirmation email and try again.',
  tooMany: `Too many tries. Wait 15 minutes and try again, or write to ${CONTACT_EMAIL}.`,
  inactive: `This booking is no longer active, so there is no trip to share. Questions? Write to ${CONTACT_EMAIL}.`,
  confirmed: 'Booking confirmed. Now add the people traveling with you.',
  verifyAgain: 'For your security, enter your booking number and email again.',
} as const

/**
 * /travel-party's side panel: what each person added gets, said before the
 * check asks for anything. Each line is a promise the senders keep
 * (lib/travel-party-server): their own email the moment they are added, never
 * a CC; the driver's details before pickup on rides; this trip only, then the
 * one review request; a stop link; the party size as the limit; removal.
 * Change these with the card's promise and the Privacy Policy sentence.
 */
export const PARTY_GETS = {
  title: 'What each person gets',
  items: [
    { key: 'copy', head: 'Their own copy of the trip', body: 'Sent the moment you add them, as their own email, never a CC.' },
    { key: 'driver', head: 'The driver’s name, plate and WhatsApp', body: 'Before pickup, on airport rides.' },
    { key: 'only', head: 'Only this trip', body: 'Then once to ask for a review. They can stop at any time.' },
  ],
  foot: 'Add up to your party size, and remove anyone at any time.',
} as const

interface LineItem {
  item_type: string | null
  title: string | null
  destination: string | null
  date: string | null
  hotel: string | null
  arrival_at: string | null
  departure_at: string | null
}

// A leg's stamp is the booking's local wall clock and a tour's date a
// calendar day: both read in UTC (a day at noon), so no zone moves them.
function shortDay(isoOrYmd: string | null): string | null {
  if (!isoOrYmd) return null
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(isoOrYmd) ? `${isoOrYmd}T12:00:00Z` : isoOrYmd)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** One line per ride or tour, for the party's cancellation notice: what and when, never money. */
export function partyTripLines(items: LineItem[], isTransfer: boolean): string[] {
  if (isTransfer) {
    return items.map((i) => {
      const legs = [
        shortDay(i.arrival_at) ? `arrival ${shortDay(i.arrival_at)}` : null,
        shortDay(i.departure_at) ? `departure ${shortDay(i.departure_at)}` : null,
      ].filter(Boolean).join(', ')
      return `Airport ride · ${(i.hotel ?? i.destination ?? 'your hotel').trim()}${legs ? ` · ${legs}` : ''}`
    })
  }
  return items
    .filter((i) => i.item_type !== 'transfer')
    .sort((x, y) => String(x.date ?? '').localeCompare(String(y.date ?? '')))
    .map((i) => `${(i.title ?? 'Tour').trim()}${shortDay(i.date) ? ` · ${shortDay(i.date)}` : ''}`)
}

/** "Ana" for a booker named Ana; never a surname, never an address. */
export function bookerName(firstName: string | null | undefined): string | null {
  const n = (firstName ?? '').trim().split(/\s+/)[0] ?? ''
  return n && n.length <= 40 && !/[@/:]/.test(n) ? n : null
}

/** "Ana's name", which the driver waits with at arrivals; the booking's name when the booker gave none. */
export function signName(addedBy: string | null): string {
  return addedBy ? `${addedBy}${/s$/i.test(addedBy) ? "'" : "'s"} name` : 'the name on the booking'
}

/**
 * Why a party member is getting a trip email, and how to stop them. Every
 * party email ends with it, the review request included, so it names
 * everything they get: this trip's emails, then one request for a review.
 */
export function partyFooter(addedBy: string | null): string {
  return `${addedBy ?? 'The person who booked'} added your email to their ${BRAND} booking, so we email you about this trip, and once after it to ask for a review. We use your address for nothing else.`
}

/**
 * The driver update (lib/driver-update) as a party member reads it. The
 * booker's copy says the driver waits at arrivals with "your name"; for someone
 * travelling with them it is the booker's. Every other line is the same.
 * tests/unit/travel-party.spec.ts fails if the booker's wording changes and
 * this stops matching it, so a copy can never say "your name" to the wrong
 * person.
 */
export function driverUpdateForParty(props: DriverUpdateProps, addedBy: string | null, stopUrl: string): DriverUpdateProps {
  const sign = signName(addedBy)
  return {
    ...props,
    lead: props.lead.replace('at arrivals with your name', `at arrivals with ${sign}`),
    // The name is its own bold part (lib/driver-update arrival steps): on a party member's copy it is the booker's.
    steps: props.steps.map((step) => step.map((part) => (part.b && part.t === 'your name' ? { ...part, t: sign } : part))),
    party: { footer: partyFooter(addedBy), stopUrl },
  }
}
