import { rideAirport } from '../lib/airports'
import { endWord } from '../lib/airport-transfers'
import { rideLine } from '../lib/email/ride-line'
import { TIME_LABEL } from '../lib/region'
import { Heading, Text, Section, Row, Column } from '@react-email/components'
import { MaplLayout, Ref, Whole, keepClock, maplStyles as s, mailColors } from './_Layout'

export interface TransferOperatorAlertProps {
  bookingRef: string
  customerName: string
  customerEmail: string
  customerPhone: string | null
  customerCountry: string | null
  specialRequests: string | null
  totalPaid: number
  currency: string
  paidAt?: string | null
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

function fmtMoney(n: number, currency: string): string {
  return `${currency === 'USD' ? '$' : `${currency} `}${n.toFixed(2)}`
}

function fmtDateTime(iso: string | null): string | null {
  if (!iso) return null
  try {
    const d = new Date(iso)
    // Flight times are stored as the local wall clock; read in UTC so the
    // driver alert never shows a timezone-shifted pickup time.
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
    return iso
  }
}

export default function TransferOperatorAlert({
  bookingRef,
  customerName,
  customerEmail,
  customerPhone,
  customerCountry,
  specialRequests,
  totalPaid,
  currency,
  transfers,
}: TransferOperatorAlertProps) {
  // A ride to the airport alone has no arrival to flight-track: what the
  // operator checks is the requested pickup against the flight.
  const departureOnly = !transfers.some((t) => t.arrivalAt) && transfers.some((t) => t.departureAt)
  return (
    <MaplLayout
      preheader={`Transfer dispatch · ${bookingRef} · ${transfers.length} ride${transfers.length !== 1 ? 's' : ''}`}
    >
      <Heading as="h1" style={s.hero} className="mapl-h1">
        Transfer dispatch · action required
      </Heading>
      <Text style={s.heroLead}>
        A paid airport transfer just landed. Assign the driver, confirm the
        vehicle, and{' '}
        {departureOnly ? 'check the pickup time against the flight' : 'flight-track arrival'}.
        Flight numbers and times are below.
      </Text>

      <Section style={{ margin: '20px 0 0' }}>
        <span style={s.refPill}>{bookingRef}</span>
      </Section>

      {/* The guest */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Guest</Text>
        </Section>
        <Section style={s.cardBody}>
          <Text style={{ ...s.body, fontWeight: 600 }}>{customerName}</Text>
          <Text style={{ ...s.body, wordBreak: 'break-word' }}>{customerEmail}</Text>
          {customerPhone && <Text style={s.body}>{customerPhone}</Text>}
          {customerCountry && <Text style={s.body}>{customerCountry}</Text>}
        </Section>
      </Section>

      {/* Transfers, flight info per leg */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>
            Transfers · {transfers.length}
          </Text>
        </Section>
        {transfers.map((t, i) => (
          <Section
            key={i}
            style={{
              padding: '14px 20px',
              borderTop: i === 0 ? 'none' : '1px solid #f0f0f0',
            }}
          >
            <Row>
              <Column style={{ verticalAlign: 'top', paddingRight: 12 }} className="mapl-stack-col">
                <Text style={{ ...s.body, fontWeight: 600, marginBottom: 4 }}>
                  {t.destination}
                </Text>
                <Text style={s.bodyMuted}>
                  {rideLine(t.zone, t) || 'Airport transfer'} ·{' '}
                  <Whole>{t.tripType === 'round_trip' ? 'Round-trip' : 'One-way'}</Whole> ·{' '}
                  <Whole>{`${t.passengers} pax`}</Whole>
                </Text>
              </Column>
              <Column style={{ verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }} className="mapl-stack-col">
                <Text style={{ ...s.rowValue, fontWeight: 600 }}>
                  {fmtMoney(t.priceUsd, currency)}
                </Text>
              </Column>
            </Row>

            {t.arrivalAt && (
              <Section style={{ marginTop: 10, paddingLeft: 12, borderLeft: `2px solid ${mailColors.washEdge}` }}>
                <Text style={s.sectionLabel}>Arrival · {rideAirport(undefined, t.zone) ?? 'Airport'} → {endWord(t.zone)}</Text>
                <Text style={{ ...s.body, marginTop: 2 }}>
                  {keepClock(fmtDateTime(t.arrivalAt))} {TIME_LABEL}
                  {t.arrivalFlight ? ` · flight ${t.arrivalFlight}` : ' · (flight not provided)'}
                </Text>
              </Section>
            )}

            {/* Gated on the timestamp alone, exactly like the arrival block above.
                Requiring round_trip meant a ONE-WAY hotel-to-airport transfer
                rendered neither leg: the guest was told what they had paid and
                where they were going, with no date, no time and no flight
                anywhere in the email, and the operator alert dropped it too. */}
            {t.departureAt && (
              <Section style={{ marginTop: 8, paddingLeft: 12, borderLeft: `2px solid ${mailColors.amberEdge}` }}>
                <Text style={s.sectionLabel}>Departure · {endWord(t.zone)} → {rideAirport(undefined, t.zone) ?? 'Airport'}</Text>
                <Text style={{ ...s.body, marginTop: 2 }}>
                  {endWord(t.zone) === 'port' ? 'Port' : 'Hotel'} pickup {keepClock(fmtDateTime(t.departureAt))} {TIME_LABEL}
                  {t.departureFlight ? ` · flight ${t.departureFlight}` : ' · (flight not provided)'}
                </Text>
              </Section>
            )}
          </Section>
        ))}
      </Section>

      {/* Special requests */}
      {specialRequests && (
        <Section style={s.card}>
          <Section style={s.highlightCardHeader}>
            <Text style={s.highlightCardHeaderText}>Special requests</Text>
          </Section>
          <Section style={s.cardBody}>
            <Text style={{ ...s.body, whiteSpace: 'pre-wrap' }}>
              {specialRequests}
            </Text>
          </Section>
        </Section>
      )}

      {/* Total */}
      <Section style={s.card}>
        <Section style={s.cardBody}>
          <Row style={{ ...s.tableRow, margin: 0 }}>
            <Column><Text style={s.rowLabel}>Total paid</Text></Column>
            <Column align="right" style={s.valueCell}>
              <Text style={{ ...s.totalValue, fontSize: 18 }}>{fmtMoney(totalPaid, currency)}</Text>
            </Column>
          </Row>
        </Section>
      </Section>

      <Text style={s.note}>
        Booking reference <Ref>{bookingRef}</Ref>. Sent automatically once a ride is
        paid for, so no reply is needed.
      </Text>
    </MaplLayout>
  )
}
