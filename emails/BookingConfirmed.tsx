import { BRAND, TIME_LABEL, TIME_ZONE } from '../lib/region'
import { paymentSplit } from '../lib/payment-split'
import { Heading, Text, Link, Section, Row, Column } from '@react-email/components'
import { MaplLayout, maplStyles as s, siteUrl } from './_Layout'
import { FACEBOOK_GROUP } from '../lib/facebook-group'
import { ADMIN_CHARGE_PERCENT } from '../lib/refund-pricing'
import { experiences } from '../lib/experiences'

export interface BookingConfirmedProps {
  bookingRef: string
  firstName: string | null
  lastName?: string | null
  email?: string | null
  phone: string | null
  country?: string | null
  pickup: string | null
  dropoff: string | null
  specialRequests?: string | null
  /**
   * The booker's link to add their travel party (lib/travel-party-server
   * travelPartyUrl). Only the booker's copy carries it; without it the
   * section is not shown.
   */
  travelPartyUrl?: string | null
  /** Itemized line totals + breakdown, server fills in whatever it has. */
  subtotal?: number | null
  bookingFee?: number | null
  transportCost?: number | null
  rewardDiscount?: number | null
  couponCode?: string | null
  couponDiscount?: number | null
  /** Portion of totalPaid that came off a gift card. Absent or 0 means none. */
  giftApplied?: number | null
  /**
   * What the card was actually charged. Omitted, it is totalPaid minus
   * giftApplied, which holds whenever a PaymentIntent took the rest. Pass 0
   * when the booking has none: checkout absorbs a gift-card remainder under
   * Stripe's 50-cent minimum and marks the booking paid with no card charge.
   */
  cardCharged?: number | null
  totalPaid: number
  currency: string
  paidAt?: string | null
  items: Array<{
    /** The tour's catalogue id, which says whether it is priced per person. */
    experienceId?: number | null
    title: string
    destination: string
    date: string
    travelers: number
    pricePerPerson?: number
    linePrice: number
  }>
}

/**
 * The per-person price to print beside "N guests", or null.
 *
 * Only a tour that IS priced per person has one, and none on sale today is:
 * each has one price for the whole party. The stored `pricePerPerson` of a
 * group tour is just the total divided by the heads, so printing it would tell
 * a party of three a price nobody was charged. Even a per-person tour prints
 * it only when it multiplies back to the line exactly.
 */
function perPersonPrice(item: BookingConfirmedProps['items'][number]): number | null {
  if (item.pricePerPerson == null || item.experienceId == null) return null
  const tour = experiences.find((e) => e.id === item.experienceId)
  if (!tour || tour.pricing.mode !== 'per_person') return null
  return Math.round(item.pricePerPerson * item.travelers * 100) === Math.round(item.linePrice * 100) ? item.pricePerPerson : null
}

function fmtMoney(n: number | null | undefined, currency: string): string {
  if (n == null || !Number.isFinite(n)) return '-'
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n).toFixed(2)
  return `${sign}${currency === 'USD' ? '$' : `${currency} `}${abs}`
}

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso)
    // A tour date is a calendar day ('2026-11-03' parses as UTC midnight); read
    // it in UTC so a server or preview in the Americas never shows the day before.
    return d.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
  } catch {
    return iso
  }
}

// The moment the card was charged: shown on Nassau's clock and labelled, never
// in whatever zone the server runs in.
function fmtDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return `${d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  })} ${TIME_LABEL}`
}

/**
 * Shopify-style guest confirmation. Single-column, white card,
 * tabular receipt, same shape Shopify uses for order confirmation.
 */
export default function BookingConfirmed(props: BookingConfirmedProps) {
  const {
    bookingRef,
    firstName,
    email,
    phone,
    country,
    pickup,
    dropoff,
    specialRequests,
    travelPartyUrl,
    subtotal,
    bookingFee,
    transportCost,
    rewardDiscount,
    couponCode,
    couponDiscount,
    giftApplied,
    cardCharged,
    totalPaid,
    currency,
    paidAt,
    items,
  } = props
  const name = firstName?.trim() || 'there'
  // Tours are sold at one all-in price: `subtotal` is the operator's cost and
  // `bookingFee` is MAPL's margin, so neither is shown. Transport and reward
  // ARE the customer's own lines and still render.
  void subtotal
  void bookingFee
  const showBreakdown =
    (transportCost != null && transportCost > 0) ||
    (rewardDiscount != null && rewardDiscount > 0) ||
    (couponDiscount != null && couponDiscount > 0)
  const { giftPaid, cardPaid, coveredByUs } = paymentSplit(totalPaid, giftApplied, cardCharged)
  const paidAtPretty = fmtDateTime(paidAt)
  const customerLines = [
    [firstName, props.lastName].filter(Boolean).join(' ').trim() || null,
    email ?? null,
    phone ?? null,
    country ?? null,
  ].filter(Boolean) as string[]

  return (
    <MaplLayout preheader={`Booking confirmed · ${bookingRef} · trip details inside`}>
      <Text style={s.eyebrowSuccess}>✓ Booking confirmed</Text>
      <Heading as="h1" style={s.hero} className="mapl-h1">
        Thank you, {name}.
      </Heading>
      <Text className="mapl-body" style={s.heroLead}>
        Your booking is confirmed. Save this email: it holds your booking
        reference, which we and your driver will use.
      </Text>

      {/* Booking ref + view button */}
      <Section style={{ margin: '20px 0 0' }}>
        <span style={s.refPill}>{bookingRef}</span>
      </Section>
      <Section style={s.ctaWrap}>
        <Link href={`${siteUrl()}/profile`} className="mapl-cta-block" style={s.cta}>
          View your booking
        </Link>
      </Section>

      {/* Itinerary card */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Heading as="h2" style={s.cardHeaderText}>
            Itinerary · {items.length} experience{items.length !== 1 ? 's' : ''}
          </Heading>
        </Section>
        {items.map((item, i) => (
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
                  {item.title}
                </Text>
                <Text className="mapl-note" style={s.bodyMuted}>
                  {item.destination} · {fmtDate(item.date)}
                </Text>
                <Text className="mapl-note" style={{ ...s.bodyMuted, marginTop: 2 }}>
                  {item.travelers} guest{item.travelers !== 1 ? 's' : ''}
                  {perPersonPrice(item) != null
                    ? ` · ${fmtMoney(perPersonPrice(item), currency)} each`
                    : ''}
                </Text>
              </Column>
              <Column style={{ verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }} className="mapl-stack-col">
                <Text style={{ ...s.rowValue, fontWeight: 600 }}>
                  {fmtMoney(item.linePrice, currency)}
                </Text>
              </Column>
            </Row>
          </Section>
        ))}
      </Section>

      {/* Order summary */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Heading as="h2" style={s.cardHeaderText}>Payment summary</Heading>
        </Section>
        <Section style={s.cardBody}>
          {showBreakdown && (
            <>
              {transportCost != null && transportCost > 0 && (
                <BreakdownLine label="Transport" value={fmtMoney(transportCost, currency)} />
              )}
              {rewardDiscount != null && rewardDiscount > 0 && (
                <BreakdownLine
                  label="Reward discount"
                  value={`− ${fmtMoney(rewardDiscount, currency)}`}
                  emphasis="emerald"
                />
              )}
              {couponDiscount != null && couponDiscount > 0 && (
                <BreakdownLine
                  label={couponCode ? `Code ${couponCode}` : 'Discount code'}
                  value={`− ${fmtMoney(couponDiscount, currency)}`}
                  emphasis="emerald"
                />
              )}
            </>
          )}
          {/* A table row, not a flex div, so Outlook keeps label and amount on one
              line. The rule above it separates the lines; alone, it would double
              the header's. */}
          <Row style={showBreakdown ? s.totalTableRow : undefined}>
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
          {/* How the total was paid, UNDER it: two parts of the total, not
              deductions from it, so no minus sign. Outside the showBreakdown
              gate on purpose, since a gift-card booking with no transport,
              reward or code would otherwise show the gross total alone and
              contradict the guest's card statement. No card line when the
              card was not charged. A sub-minimum remainder checkout absorbed gets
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

      {/* Customer details */}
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

      {/* Pickup & drop-off */}
      {(pickup || dropoff) && (
        <Section style={s.card}>
          <Section style={s.cardHeader}>
            <Heading as="h2" style={s.cardHeaderText}>Pickup &amp; drop-off</Heading>
          </Section>
          <Section style={s.cardBody}>
            {pickup && (
              <Text className="mapl-body" style={s.body}>
                <strong style={{ fontWeight: 600 }}>Pickup:</strong> {pickup}
              </Text>
            )}
            {dropoff && dropoff !== pickup && (
              <Text className="mapl-body" style={{ ...s.body, marginTop: 6 }}>
                <strong style={{ fontWeight: 600 }}>Drop-off:</strong> {dropoff}
              </Text>
            )}
          </Section>
        </Section>
      )}

      {/* Special requests, highlighted card */}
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

      {/* What happens next */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Heading as="h2" style={s.cardHeaderText}>Before you go</Heading>
        </Section>
        <Section style={s.cardBody}>
          <ul style={s.steps}>
            <li className="mapl-body" style={{ ...s.step, marginTop: 0 }}>
              {/* Our tour partner sets each tour's pickup time; we pass it on
                  before the day (lib/help-faqs says the same). Every tour is
                  private: the driver picks the party up where checkout recorded,
                  a hotel, a villa, the airport or the cruise port. */}
              We will confirm your pickup time with you before the day. Your
              driver picks you up where you told us at checkout, in a private
              car or van, and brings you back.
            </li>
            <li className="mapl-body" style={s.step}>
              Bring comfortable shoes, sunscreen, some water, and a card or cash
              for entry fees and lunch. For a beach, a towel and swimwear too.
            </li>
            <li className="mapl-body" style={s.step}>
              Flexible cancellation within 48 hours of booking. Request it from
              your Profile page, or reply to this email, and we will review it.
              Refunds are less an administration charge equivalent to {ADMIN_CHARGE_PERCENT} of the
              total amount of fees paid plus taxes (if applicable).
            </li>
          </ul>
          <Text className="mapl-note" style={s.note}>
            Questions? Reply to this email any time, and a person writes back
            within 24&nbsp;hours.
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
              these trip details.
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

function BreakdownLine({
  label,
  value,
  emphasis,
}: {
  label: string
  value: string
  emphasis?: 'emerald'
}) {
  // A table row, not a flex div, so Outlook keeps label and amount on one line.
  return (
    <Row style={{ margin: '0 0 8px' }}>
      <Column>
        <Text style={s.rowLabel}>{label}</Text>
      </Column>
      <Column align="right" style={s.valueCell}>
        <Text
          style={{
            ...s.rowValue,
            color: emphasis === 'emerald' ? '#1d7a50' : s.rowValue.color,
            fontWeight: emphasis === 'emerald' ? 600 : (s.rowValue.fontWeight as number) || 400,
          }}
        >
          {value}
        </Text>
      </Column>
    </Row>
  )
}
