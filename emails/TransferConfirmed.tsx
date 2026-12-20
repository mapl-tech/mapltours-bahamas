import { AIRPORTS, rideAirport } from '../lib/airports'
import { endWord } from '../lib/airport-transfers'
import { rideLine } from '../lib/email/ride-line'
import { AIRPORT_TIME_MIN, leadWords } from '../lib/booking-window'
import { BRAND, TIME_LABEL, TIME_ZONE } from '../lib/region'
import { paymentSplit } from '../lib/payment-split'
import { Heading, Text, Link, Section, Row, Column } from '@react-email/components'
import { MaplLayout, Whole, keepClock, maplStyles as s, siteUrl, supportEmail } from './_Layout'
import { FACEBOOK_GROUP } from '../lib/facebook-group'
import { ADMIN_CHARGE_PERCENT } from '../lib/refund-pricing'

export interface TransferConfirmedProps {
  bookingRef: string
  firstName: string | null
  lastName?: string | null
  email?: string | null
  customerPhone: string | null
  country?: string | null
  /** Per-leg breakdown, server fills these when we have them. */
  subtotal?: number | null
  bookingFee?: number | null
  /** A code applied at checkout; the total is already net of it. */
  couponCode?: string | null
  couponDiscount?: number | null
  totalPaid: number
  /** Portion of totalPaid that came off a gift card. Absent or 0 means none. */
  giftApplied?: number | null
  /**
   * What the card was actually charged. Omitted, it is totalPaid minus
   * giftApplied, which holds whenever a PaymentIntent took the rest. Pass 0
   * when the booking has none: checkout absorbs a gift-card remainder under
   * Stripe's 50-cent minimum and marks the booking paid with no card charge.
   */
  cardCharged?: number | null
  currency: string
  paidAt?: string | null
  specialRequests?: string | null
  /**
   * The booker's link to add their travel party (lib/travel-party-server
   * travelPartyUrl). Only the booker's copy carries it; without it the
   * section is not shown.
   */
  travelPartyUrl?: string | null
  transfers: Array<{
    destination: string
    zone: string
    tripType: 'one_way' | 'round_trip'
    passengers: number
    priceUsd: number
    arrivalFlight: string | null
    arrivalAt: string | null
    departureFlight: string | null
    departureAt: string | null
  }>
}

function fmtMoney(n: number | null | undefined, currency: string): string {
  if (n == null || !Number.isFinite(n)) return '-'
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n).toFixed(2)
  return `${sign}${currency === 'USD' ? '$' : `${currency} `}${abs}`
}

// Leg labels in sentence case, so they read as labels inside the card rather
// than as a second set of card titles.
const legLabel = { ...s.sectionLabel, textTransform: 'none' as const, letterSpacing: 0 }

function fmtDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null
  try {
    const d = new Date(iso)
    // Flight times are stored as the local wall clock; read in UTC so they
    // never shift to the mail client's or server's local timezone.
    return d.toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    })
  } catch {
    return null
  }
}

// The moment the card was charged is a real instant, not a wall-clock: show it
// on Nassau's clock and say so, like the legs.
function fmtPaidAt(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return `${d.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  })} ${TIME_LABEL}`
}

export default function TransferConfirmed(props: TransferConfirmedProps) {
  const {
    bookingRef,
    firstName,
    email,
    customerPhone,
    country,
    subtotal,
    bookingFee,
    couponCode,
    couponDiscount,
    totalPaid,
    giftApplied,
    cardCharged,
    currency,
    paidAt,
    specialRequests,
    travelPartyUrl,
    transfers,
  } = props
  const name = firstName?.trim() || 'there'
  // A leg exists when its timestamp is set. A ride with a departure and no
  // arrival is a hotel-to-airport one-way: the guest is picked up at the hotel
  // and dropped at the airport, so the arrivals promise and the "On arrival"
  // card would both be wrong for them. Anything with an arrival leg, and a
  // ride with no timestamps at all, keeps the arrival copy.
  const departureOnly = !transfers.some((t) => t.arrivalAt) && transfers.some((t) => t.departureAt)
  // The airport the rides meet: each ride's zone names it ("NAS:cable-beach"); a cart's rides share one.
  const code = rideAirport(undefined, transfers[0]?.zone)
  const airportName = code ? AIRPORTS[code].name : 'the airport'
  const airportShort = code ? `${AIRPORTS[code].short} (${code})` : 'the airport'
  // The town end is a hotel or a villa, or the cruise port, which is a pier with no hotel door to wait at.
  const atPort = endWord(transfers.find((t) => t.departureAt)?.zone) === 'port'
  const fliesHome = transfers.some((t) => t.departureAt)
  // Transfers are quoted and sold at ONE all-in price. `subtotal` is the
  // driver's wholesale cost and `bookingFee` is MAPL's margin, so they are
  // never itemised here: that would publish internal costs to the guest.
  // The only line above the total is a code the guest applied, shown
  // against the fare they were quoted.
  void subtotal
  void bookingFee
  const hasCoupon = couponDiscount != null && couponDiscount > 0
  const { giftPaid, cardPaid, coveredByUs } = paymentSplit(totalPaid, giftApplied, cardCharged)
  const paidAtPretty = fmtPaidAt(paidAt)
  const customerLines = [
    [firstName, props.lastName].filter(Boolean).join(' ').trim() || null,
    email ?? null,
    customerPhone ?? null,
    country ?? null,
  ].filter(Boolean) as string[]

  return (
    <MaplLayout preheader={`Transfer confirmed · ${bookingRef} · ${airportShort} ride details`}>
      <Text style={s.eyebrowSuccess}>✓ Transfer confirmed</Text>
      <Heading as="h1" style={s.hero} className="mapl-h1">
        Thank you, {name}.
      </Heading>
      <Text className="mapl-body" style={s.heroLead}>
        Your transfer{transfers.length > 1 ? 's are' : ' is'} confirmed.{' '}
        {departureOnly
          ? `Your driver will pick you up at ${atPort ? 'the cruise port' : 'your hotel'} and take you to ${airportName}.`
          : 'Your driver will be waiting at arrivals with your name.'}{' '}
        Your booking reference:
      </Text>

      <Section style={{ margin: '20px 0 0' }}>
        <span style={s.refPill}>{bookingRef}</span>
      </Section>

      {/* Itinerary card, per-leg flight info */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Heading as="h2" style={s.cardHeaderText}>
            Itinerary · {transfers.length} transfer{transfers.length !== 1 ? 's' : ''}
          </Heading>
        </Section>
        {transfers.map((t, i) => (
          <Section
            key={i}
            style={{
              padding: '18px 20px',
              borderTop: i === 0 ? 'none' : '1px solid #F1ECE3',
            }}
          >
            <Row>
              <Column style={{ verticalAlign: 'top', paddingRight: 12 }} className="mapl-stack-col">
                <Text className="mapl-body" style={{ ...s.body, fontWeight: 600, marginBottom: 4 }}>
                  {t.destination}
                </Text>
                <Text className="mapl-note" style={s.bodyMuted}>
                  {rideLine(t.zone, t) || 'Airport transfer'} ·{' '}
                  <Whole>{t.tripType === 'round_trip' ? 'Round-trip' : 'One-way'}</Whole> ·{' '}
                  <Whole>{`${t.passengers} passenger${t.passengers !== 1 ? 's' : ''}`}</Whole>
                </Text>
              </Column>
              <Column style={{ verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }} className="mapl-stack-col">
                <Text style={{ ...s.rowValue, fontWeight: 600 }}>
                  {fmtMoney(t.priceUsd, currency)}
                </Text>
              </Column>
            </Row>

            {t.arrivalAt && (
              <Section style={{ marginTop: 12, paddingLeft: 12, borderLeft: '2px solid #E7E1D6' }}>
                <Text style={legLabel}>Arrival · {rideAirport(undefined, t.zone) ?? 'Airport'} → {endWord(t.zone)}</Text>
                <Text className="mapl-body" style={{ ...s.body, marginTop: 2 }}>
                  {keepClock(fmtDateTime(t.arrivalAt))} {TIME_LABEL}
                  {t.arrivalFlight ? ` · flight ${t.arrivalFlight}` : ''}
                </Text>
              </Section>
            )}

            {/* Gated on the timestamp alone, exactly like the arrival block above.
                Requiring round_trip meant a ONE-WAY hotel-to-airport transfer
                rendered neither leg: the guest was told what they had paid and
                where they were going, with no date, no time and no flight
                anywhere in the email, and the operator alert dropped it too. */}
            {t.departureAt && (
              <Section style={{ marginTop: 8, paddingLeft: 12, borderLeft: '2px solid #E7E1D6' }}>
                <Text style={legLabel}>Departure · {endWord(t.zone)} → {rideAirport(undefined, t.zone) ?? 'Airport'}</Text>
                <Text className="mapl-body" style={{ ...s.body, marginTop: 2 }}>
                  {endWord(t.zone) === 'port' ? 'Port' : 'Hotel'} pickup {keepClock(fmtDateTime(t.departureAt))} {TIME_LABEL}
                  {t.departureFlight ? ` · flight ${t.departureFlight}` : ''}
                </Text>
              </Section>
            )}
          </Section>
        ))}
      </Section>

      {/* The upsell follows the ride it adds to, so the guest checks the booking
          first; 12px above and 28px below keep it with the ride. */}
      <Section style={{ ...s.ctaWrap, margin: '12px 0 0' }}>
        <Link href={`${siteUrl()}/explore`} className="mapl-cta-block" style={s.cta}>
          Add tours to your trip
        </Link>
      </Section>

      {/* Order summary */}
      <Section style={{ ...s.card, marginTop: 28 }}>
        <Section style={s.cardHeader}>
          <Heading as="h2" style={s.cardHeaderText}>Payment summary</Heading>
        </Section>
        <Section style={s.cardBody}>
          {hasCoupon && (
            <>
              <BreakdownLine label="Fare" value={fmtMoney(totalPaid + couponDiscount, currency)} />
              <BreakdownLine label={couponCode ? `Code ${couponCode}` : 'Discount code'} value={`− ${fmtMoney(couponDiscount, currency)}`} emphasis="emerald" />
            </>
          )}
          {/* A table row, not a flex div, so Outlook keeps label and amount on one
              line. The rule above it separates the lines; alone, it would double
              the header's. */}
          <Row style={hasCoupon ? s.totalTableRow : undefined}>
            <Column>
              <Text style={s.totalLabel}>
                Total paid
                {paidAtPretty && (
                  <span
                    style={{
                      display: 'block',
                      marginTop: 2,
                      fontFamily: 'inherit',
                      fontSize: 13,
                      fontWeight: 400,
                      color: '#6E6A62',
                      letterSpacing: 0,
                    }}
                  >
                    {paidAtPretty}
                  </span>
                )}
              </Text>
            </Column>
            <Column align="right" style={s.valueCell}>
              <Text style={s.totalValue}>{fmtMoney(totalPaid, currency)}</Text>
            </Column>
          </Row>
          {/* A gift-funded booking's card was charged LESS than the total,
              and the guest will check this email against their own card
              statement. So say how the total was paid, UNDER it: two parts
              of the total, not deductions from it, so no minus sign. No card
              line when the card was not charged. A sub-minimum remainder checkout absorbed gets
              its own line, so the parts add up to the total. */}
          {giftPaid > 0 && (
            <div style={{ marginTop: 12 }}>
              <BreakdownLine label="Paid with gift card" value={fmtMoney(giftPaid, currency)} />
              {cardPaid > 0 && <BreakdownLine label="Paid by card" value={fmtMoney(cardPaid, currency)} />}
              {coveredByUs > 0 && <BreakdownLine label={`Covered by ${BRAND}`} value={fmtMoney(coveredByUs, currency)} />}
            </div>
          )}
        </Section>
      </Section>

      {/* Customer */}
      {customerLines.length > 0 && (
        <Section style={s.card}>
          <Section style={s.cardHeader}>
            <Heading as="h2" style={s.cardHeaderText}>Your details</Heading>
          </Section>
          <Section style={s.cardBody}>
            {customerLines.map((line, i) => (
              <Text key={i} className="mapl-body" style={{ ...s.body, wordBreak: 'break-word' }}>
                {line}
              </Text>
            ))}
          </Section>
        </Section>
      )}

      {/* Special requests */}
      {specialRequests && (
        <Section style={s.card}>
          <Section style={s.highlightCardHeader}>
            <Text style={s.highlightCardHeaderText}>Special requests</Text>
          </Section>
          <Section style={s.cardBody}>
            <Text className="mapl-body" style={{ ...s.body, whiteSpace: 'pre-wrap' }}>
              {specialRequests}
            </Text>
          </Section>
        </Section>
      )}

      {/* On the ground: how to find the driver at the airport, or for a ride
          to the airport the pickup in town. The driver's details, the time a
          flight home needs and the inbox are shared. */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Heading as="h2" style={s.cardHeaderText}>
            {departureOnly ? 'Before you go' : `On arrival at ${airportShort}`}
          </Heading>
        </Section>
        <Section style={s.cardBody}>
          <ul style={s.steps}>
            {departureOnly ? (
              <>
                <li className="mapl-body" style={{ ...s.step, marginTop: 0 }}>
                  Be ready a few minutes before your pickup time. Your driver
                  will be waiting {atPort ? 'outside the port' : 'outside your hotel'}.
                </li>
                <li className="mapl-body" style={s.step}>
                  If your flight time changes, reply to this email and we will
                  adjust your pickup.
                </li>
              </>
            ) : (
              <>
                <li className="mapl-body" style={{ ...s.step, marginTop: 0 }}>Clear immigration, collect your bags and go through customs.</li>
                <li className="mapl-body" style={s.step}>
                  Walk out through the arrivals doors. Your driver will be
                  waiting there with your name.
                </li>
              </>
            )}
            <li className="mapl-body" style={s.step}>
              Before your pickup we email you your driver&rsquo;s name, vehicle,
              plate and WhatsApp number.
            </li>
            {fliesHome && (
              <li className="mapl-body" style={s.step}>
                For your flight home, allow {leadWords(AIRPORT_TIME_MIN)} at the airport: flights to
                the United States clear US customs in Nassau, before you board.
              </li>
            )}
            <li className="mapl-body" style={s.step}>
              Reach us any time at{' '}
              <Link href={`mailto:${supportEmail()}`} style={s.link}>
                {supportEmail()}
              </Link>
            </li>
          </ul>
          <Text className="mapl-note" style={s.note}>
            Flexible cancellation within 48 hours of booking. Request it from
            your Profile page, or reply to this email, and we will review it.
            Refunds are less an administration charge equivalent to {ADMIN_CHARGE_PERCENT} of the
            total amount of fees paid plus taxes (if applicable). Safe travels.
          </Text>
        </Section>
      </Section>
      {/* The travel party: the booker can send each person their own copy,
          from any device. */}
      {travelPartyUrl && (
        <Section style={s.card}>
          <Section style={s.cardHeader}>
            <Heading as="h2" style={s.cardHeaderText}>Traveling with others?</Heading>
          </Section>
          <Section style={s.cardBody}>
            <Text className="mapl-body" style={{ ...s.body, margin: 0 }}>
              Add their email addresses and each person gets their own copy of
              these trip details, plus the driver&apos;s name, plate and WhatsApp
              before pickup.
            </Text>
            <Section style={{ ...s.ctaWrap, margin: '14px 0 0' }}>
              <Link href={travelPartyUrl} className="mapl-cta-block" style={{ ...s.ctaGhost, padding: '13px 29px' }}>
                Add your travel party
              </Link>
            </Section>
          </Section>
        </Section>
      )}
      {/* The guests' Facebook group, once this site has one: after the last
          card, a quiet ghost button (44px tall) under one line, so the booking
          details stay the point of this email. */}
      {FACEBOOK_GROUP && (<>
      <Text className="mapl-body" style={{ ...s.note, marginTop: 32 }}>
        Counting down? Ask our local drivers anything in our Facebook group, {FACEBOOK_GROUP.name}.
      </Text>
      <Section style={{ ...s.ctaWrap, margin: '12px 0 4px' }}>
        <Link href={FACEBOOK_GROUP.url} className="mapl-cta-block" style={{ ...s.ctaGhost, padding: '13px 29px' }}>
          Join our Facebook group
        </Link>
      </Section>
      </>)}
    </MaplLayout>
  )
}

function BreakdownLine({ label, value, emphasis }: { label: string; value: string; emphasis?: 'emerald' }) {
  // A table row, not a flex div, so Outlook keeps label and amount on one line.
  return (
    <Row style={{ margin: '0 0 8px' }}>
      <Column>
        <Text style={s.rowLabel}>{label}</Text>
      </Column>
      <Column align="right" style={s.valueCell}>
        <Text style={emphasis === 'emerald' ? { ...s.rowValue, color: '#1d7a50', fontWeight: 600 } : s.rowValue}>{value}</Text>
      </Column>
    </Row>
  )
}
