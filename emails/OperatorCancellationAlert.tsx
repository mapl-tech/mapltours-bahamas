import { Heading, Text, Section, Row, Column } from '@react-email/components'
import { MaplLayout, Ref, maplStyles as s } from './_Layout'

export interface OperatorCancellationAlertProps {
  bookingRef: string
  customerName: string
  customerEmail: string | null
  customerPhone: string | null
  totalPaid: number
  refundAmount: number
  adminCharge: number
  currency: string
  isTransfer?: boolean
  /** Set when the refund came from the Stripe Dashboard rather than the app. */
  source?: 'self-serve' | 'dashboard'
  /**
   * False for the driver's blind copy: the stand-down without the Money section, because what the guest paid, the
   * charge we keep and the refund are the office's, as on the new-booking alert.
   */
  showMoney?: boolean
  items: Array<{
    title: string
    destination: string
    date: string
    travelers: number
  }>
}

function fmtMoney(n: number, currency: string): string {
  return `${currency === 'USD' ? '$' : `${currency} `}${Math.abs(n).toFixed(2)}`
}

/** A trip day (YYYY-MM-DD) read as that calendar day, whatever zone the server runs in. */
function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    })
  } catch {
    return iso
  }
}

/**
 * Internal alert: a trip is OFF.
 *
 * The operational point is the dates, not the money: a driver is still holding
 * these slots and has to be stood down. Dates lead; the refund figures follow
 * for reconciliation.
 */
export default function OperatorCancellationAlert({
  bookingRef,
  customerName,
  customerEmail,
  customerPhone,
  totalPaid,
  refundAmount,
  adminCharge,
  currency,
  isTransfer = false,
  source = 'self-serve',
  showMoney = true,
  items,
}: OperatorCancellationAlertProps) {
  const dates = items.map((i) => i.date).filter(Boolean).sort()

  return (
    <MaplLayout
      preheader={`CANCELLED · ${bookingRef} · ${showMoney ? `${fmtMoney(refundAmount, currency)} refunded · ` : ''}stand down ${dates.length || 'the'} date${dates.length === 1 ? '' : 's'}`}
    >
      <Text style={{ ...s.eyebrow, color: '#B42318' }}>Cancelled &middot; action required</Text>

      <Heading as="h1" style={s.hero} className="mapl-h1">
        {isTransfer ? 'Transfer' : 'Booking'} cancelled
      </Heading>
      <Text style={s.heroLead}>
        <Ref>{bookingRef}</Ref> has been
        {source === 'dashboard' ? ' cancelled and refunded from the Stripe Dashboard' : ' cancelled by the guest and refunded'}.
        Release the driver and the vehicle for the date{dates.length === 1 ? '' : 's'} below.
      </Text>

      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Stand down</Text>
        </Section>
        <Section style={s.cardBody}>
          {items.length === 0 && <Text style={s.bodyMuted}>No line items on this booking.</Text>}
          {items.map((item, i) => (
            <Text key={i} style={{ ...s.body, margin: i === 0 ? 0 : '10px 0 0' }}>
              {item.title}
              <br />
              <span style={{ color: '#6E6A62', fontSize: 13.5 }}>
                {item.destination}
                {item.date ? ` · ${fmtDate(item.date)}` : ''}
                {item.travelers ? ` · ${item.travelers} pax` : ''}
              </span>
            </Text>
          ))}
        </Section>
      </Section>

      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Guest</Text>
        </Section>
        <Section style={s.cardBody}>
          <Text style={s.body}>{customerName}</Text>
          <Text style={{ ...s.bodyMuted, margin: '4px 0 0' }}>
            {customerEmail ?? 'no email on record'}
            {customerPhone ? ` · ${customerPhone}` : ''}
          </Text>
        </Section>
      </Section>

      {showMoney && (<>
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Money</Text>
        </Section>
        <Section style={s.cardBody}>
          <Row style={s.tableRow}>
            <Column><Text style={s.rowLabel}>Originally paid</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.rowValue}>{fmtMoney(totalPaid, currency)}</Text></Column>
          </Row>
          <Row style={s.tableRow}>
            <Column><Text style={s.rowLabel}>Administration charge retained</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.rowValue}>{fmtMoney(adminCharge, currency)}</Text></Column>
          </Row>
          <Row style={s.totalTableRow}>
            <Column><Text style={s.totalLabel}>Refunded to the guest</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.totalValue}>{fmtMoney(refundAmount, currency)}</Text></Column>
          </Row>
        </Section>
      </Section>

      <Text style={s.note}>
        Stripe keeps its original processing fee on refunds, so the retained
        administration charge is not all margin. Reference <Ref>{bookingRef}</Ref>.
      </Text>
      </>)}
      {!showMoney && <Text style={s.note}>Reference <Ref>{bookingRef}</Ref>.</Text>}
    </MaplLayout>
  )
}
