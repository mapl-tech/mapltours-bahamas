import { Heading, Text, Link, Section, Row, Column } from '@react-email/components'
import { experiences, type Experience } from '../lib/experiences'
import { picksUpAtPort } from '../lib/tour-facts'
import { MaplLayout, Ref, keepCount, maplStyles as s, siteUrl } from './_Layout'
import { ADMIN_CHARGE_PERCENT } from '../lib/refund-pricing'
import { BRAND } from '../lib/region'

export interface AbandonedCartProps {
  firstName: string | null
  /** Human booking reference, shown so support can tie a reply to the cart. */
  bookingRef: string
  currency: string
  /** Grand total they were about to pay. */
  total: number
  /** Where "Finish booking" points (explore for tours, transfers for rides). */
  ctaUrl: string
  ctaLabel: string
  /** What the cart holds, so the reasons to book are about that: a tour day or an airport ride. */
  kind?: 'tour' | 'transfer'
  /** What they left behind. `sub` is a short second line (destination, date). */
  items: Array<{ title: string; sub: string; price: number }>
  /** The signed stop link (also sent as List-Unsubscribe); omitted only when no key is set. */
  stopUrl?: string | null
}

function fmtMoney(n: number | null | undefined, currency: string): string {
  if (n == null || !Number.isFinite(n)) return '-'
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n).toFixed(2)
  return `${sign}${currency === 'USD' ? '$' : `${currency} `}${abs}`
}

/**
 * Abandoned-cart recovery. Sent once, a while after a checkout was started
 * but never paid. Warm, low pressure, one clear button back to finish.
 */
export default function AbandonedCart(props: AbandonedCartProps) {
  const { firstName, bookingRef, currency, total, ctaUrl, ctaLabel, items, kind = 'tour', stopUrl } = props
  const name = firstName?.trim() || 'there'
  // Two true things about what is in the cart, a ride or a tour, never the
  // other's. A saved ride may run either way, so neither line is about landing.
  // A tour's lines hold for every tour in this cart: the cruise port only when
  // each one starts there (the ride to the dolphins starts at a hotel or villa),
  // and a driver for the group, not one who "shows you around" (the ride to the
  // dolphins' driver takes you there and back).
  const tours = items.map((i) => experiences.find((e) => e.title === i.title)).filter((e): e is Experience => !!e)
  const allFromPort = tours.length > 0 && tours.every(picksUpAtPort)
  const reasons = kind === 'transfer'
    ? ['A private car or van for your party alone, at one fixed fare.', "Before pickup you get your driver's name, vehicle, plate and WhatsApp number."]
    : [
        'Your own licensed local driver, for your group alone.',
        allFromPort
          ? 'Pickup at your hotel, your villa or the cruise port, and the ride back, are in the price.'
          : 'Pickup at your hotel or villa, and the ride back, are in the price.',
      ]

  return (
    <MaplLayout preheader={`Your trip is still saved, ${name}. Pick up where you left off.`}>
      <Text style={s.eyebrow}>Your trip is saved</Text>
      <Heading as="h1" style={s.hero} className="mapl-h1">
        Still thinking it over, {name}?
      </Heading>
      {/* Only what is true wherever this is opened: nothing is "held" (there
          is no stock to hold on a private trip), and the cart itself lives in
          the browser it was built in. */}
      <Text style={s.heroLead}>
        Your trip is below, ready to finish whenever you are. On the phone or
        computer you started on, checkout still has it as you left it. Prices
        are in USD, and nothing is charged until you check out.
      </Text>

      <Section style={s.ctaWrap}>
        <Link href={ctaUrl} style={s.cta}>
          {ctaLabel}
        </Link>
      </Section>

      {/* What they left behind */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>
            In your cart · {items.length} item{items.length !== 1 ? 's' : ''}
          </Text>
        </Section>
        {items.map((item, i) => (
          <Section
            key={i}
            style={{
              padding: '16px 20px',
              borderTop: i === 0 ? 'none' : '1px solid #f0f0f0',
            }}
          >
            <Row>
              <Column style={{ verticalAlign: 'top', paddingRight: 12 }} className="mapl-stack-col">
                <Text style={{ ...s.body, fontWeight: 600, marginBottom: 4 }}>
                  {item.title}
                </Text>
                {item.sub ? <Text style={s.bodyMuted}>{keepCount(item.sub)}</Text> : null}
              </Column>
              <Column style={{ verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }} className="mapl-stack-col">
                <Text style={{ ...s.rowValue, fontWeight: 600 }}>
                  {fmtMoney(item.price, currency)}
                </Text>
              </Column>
            </Row>
          </Section>
        ))}
        {/* Straight under the last line: its own padding and the total's rule are the space between them. */}
        <Section style={{ ...s.cardBody, paddingTop: 0 }}>
          <Row style={s.totalTableRow}>
            <Column><Text style={s.totalLabel}>Your total</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.totalValue}>{fmtMoney(total, currency)}</Text></Column>
          </Row>
        </Section>
      </Section>

      {/* Reassurance */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Why book with {BRAND}</Text>
        </Section>
        <Section style={s.cardBody}>
          <Text style={s.body}>· {reasons[0]}</Text>
          <Text style={{ ...s.body, marginTop: 6 }}>
            · {reasons[1]}
          </Text>
          <Text style={{ ...s.body, marginTop: 6 }}>
            · Flexible cancellation within 48 hours of booking, less a {ADMIN_CHARGE_PERCENT} administration
            charge plus taxes (if applicable).
          </Text>
          <Text style={s.note}>
            Questions before you book? Reply to this email any time. Reference{' '}
            <Ref>{bookingRef}</Ref>.
          </Text>
        </Section>
      </Section>

      <Section style={{ margin: '18px 0 0' }}>
        <Link href={siteUrl()} style={{ ...s.bodyMuted, textDecoration: 'underline' }}>
          Browse more experiences
        </Link>
      </Section>

      {stopUrl ? (
        <Text style={s.footnote}>
          Not planning this trip any more?{' '}
          <Link href={stopUrl} style={{ color: 'inherit', textDecoration: 'underline' }}>
            Stop these reminders
          </Link>
          .
        </Text>
      ) : null}
    </MaplLayout>
  )
}
