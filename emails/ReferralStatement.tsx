import { Heading, Text, Link, Section } from '@react-email/components'
import { MaplLayout, maplStyles as s } from './_Layout'
import { ComingPanel, TripRows } from './ReferralNews'

/**
 * A referral partner's monthly statement (lib/referrals/digest statementFor),
 * sent on the 1st when there is something to report: the bookings made with
 * their codes in the month just ended, what was paid to them in it and
 * today, and what is still coming. Every figure comes from the same ledger as
 * the referral page. No guest's name or contact details.
 */

export interface ReferralStatementProps {
  firstName: string
  monthLabel: string
  bookings: number
  commission: string
  paidInMonth: string
  sentToday: string | null
  lines: Array<{ what: string; days: string; code: string; guestPaid: string; commission: string; sentence: string; struck: boolean }>
  coming: { total: string; sentence: string; needsAccount: boolean } | null
  pageUrl: string
  supportEmail: string
  preheader: string
}

const cell = { padding: '10px 0', borderTop: '1px solid #F1ECE3', verticalAlign: 'top' as const }

function Row({ label, value, first }: { label: string; value: string; first?: boolean }) {
  return (
    <tr>
      <td style={{ ...cell, borderTop: first ? 'none' : cell.borderTop }}>
        <Text className="mapl-body" style={{ ...s.body, margin: 0 }}>{label}</Text>
      </td>
      <td style={{ ...cell, borderTop: first ? 'none' : cell.borderTop, textAlign: 'right', whiteSpace: 'nowrap', paddingLeft: 12 }}>
        <Text className="mapl-body" style={{ ...s.body, margin: 0, fontWeight: 700 }}>{value}</Text>
      </td>
    </tr>
  )
}

export default function ReferralStatement(p: ReferralStatementProps) {
  return (
    <MaplLayout preheader={p.preheader} title={`Your ${p.monthLabel} referral statement`}>
      <Text style={s.eyebrow}>Referrals</Text>
      <Heading as="h1" style={s.hero} className="mapl-h1">Your {p.monthLabel} statement.</Heading>
      <Text className="mapl-body" style={s.heroLead}>
        Hi {p.firstName}, here is how {p.monthLabel} went for your referral codes.
      </Text>

      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Heading as="h2" style={s.cardHeaderText}>{p.monthLabel} at a glance</Heading>
        </Section>
        <Section style={{ padding: '4px 20px 8px' }}>
          <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse' }}>
            <tbody>
              <Row first label="Bookings with your codes" value={String(p.bookings)} />
              <Row label="Your commission on them" value={p.commission} />
              <Row label={`Paid to you in ${p.monthLabel}`} value={p.paidInMonth} />
              {p.sentToday && <Row label="Sent to you today" value={p.sentToday} />}
            </tbody>
          </table>
        </Section>
      </Section>

      {p.lines.length > 0 && (
        <Section style={s.card}>
          <Section style={s.cardHeader}>
            <Heading as="h2" style={s.cardHeaderText}>{p.lines.length === 1 ? `The booking in ${p.monthLabel}` : `The ${p.lines.length} bookings in ${p.monthLabel}`}</Heading>
          </Section>
          <Section style={{ padding: '4px 20px 8px' }}>
            <TripRows lines={p.lines} />
          </Section>
        </Section>
      )}

      {p.coming && <ComingPanel coming={p.coming} />}

      <Section style={s.ctaWrap}>
        <Link href={p.pageUrl} className="mapl-cta-block" style={s.cta}>{p.coming?.needsAccount ? 'Add my Wise account' : 'See my referral page'}</Link>
      </Section>

      <Text className="mapl-note" style={{ ...s.note, marginTop: 20 }}>
        We send this statement on the 1st of each month when there is something to report. Questions? Reply to this email or write to{' '}
        <Link href={`mailto:${p.supportEmail}`} style={s.link}>{p.supportEmail}</Link>.
      </Text>
    </MaplLayout>
  )
}
