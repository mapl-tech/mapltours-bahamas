import { Heading, Text, Link, Section } from '@react-email/components'
import { MaplLayout, maplStyles as s } from './_Layout'

/**
 * A referral partner's weekly news (lib/referrals/digest newsFor), sent on a
 * Monday only when something changed since the last one: a booking made with
 * one of their codes, a commission now earned, one on hold, one that counts
 * again, or a booking not counted. Every line comes from the same ledger as
 * the referral page. No guest's name or contact details.
 */

export type ReferralNewsKind = 'booked' | 'earned' | 'counts_again' | 'on_hold' | 'not_counted'

export interface ReferralNewsLine {
  kind: ReferralNewsKind
  what: string
  days: string
  code: string
  guestPaid: string
  commission: string
  sentence: string
  struck: boolean
}

export interface ReferralNewsProps {
  firstName: string
  headline: string
  lines: ReferralNewsLine[]
  coming: { total: string; sentence: string; needsAccount: boolean } | null
  pageUrl: string
  supportEmail: string
  preheader: string
}

const HEADINGS: Record<ReferralNewsKind, [string, string]> = {
  booked: ['New booking', 'New bookings'],
  earned: ['Earned', 'Earned'],
  counts_again: ['Counts again', 'Count again'],
  on_hold: ['On hold', 'On hold'],
  not_counted: ['Not counted', 'Not counted'],
}
const ORDER: ReferralNewsKind[] = ['booked', 'earned', 'counts_again', 'on_hold', 'not_counted']

const cell = { padding: '12px 0', borderTop: '1px solid #F1ECE3', verticalAlign: 'top' as const }

export function TripRows({ lines }: { lines: Array<Pick<ReferralNewsLine, 'what' | 'days' | 'code' | 'guestPaid' | 'commission' | 'sentence' | 'struck'>> }) {
  return (
    <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse' }}>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i}>
            <td style={{ ...cell, borderTop: i === 0 ? 'none' : cell.borderTop }}>
              <Text className="mapl-body" style={{ ...s.body, margin: 0, fontWeight: 600 }}>{l.what}</Text>
              <Text className="mapl-note" style={{ ...s.bodyMuted, margin: '2px 0 0' }}>
                {l.days} · code {l.code} · guest paid {l.guestPaid}
              </Text>
              <Text className="mapl-body" style={{ ...s.body, margin: '6px 0 0' }}>{l.sentence}</Text>
            </td>
            <td style={{ ...cell, borderTop: i === 0 ? 'none' : cell.borderTop, textAlign: 'right', whiteSpace: 'nowrap', paddingLeft: 12 }}>
              {/* Struck when not earned; the sentence beside it says why in words, so colour and the line are never the only cue. */}
              <Text className="mapl-body" style={{ ...s.body, margin: 0, fontWeight: 700, ...(l.struck ? { textDecoration: 'line-through', color: '#6B655C' } : {}) }}>
                {l.commission}
              </Text>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function ComingPanel({ coming }: { coming: NonNullable<ReferralNewsProps['coming']> }) {
  return (
    <Section style={s.panel}>
      <Text style={s.panelKicker}>Coming to you</Text>
      <Text className="mapl-body" style={{ ...s.panelBody, fontSize: 20, fontWeight: 700 }}>{coming.total}</Text>
      <Text className="mapl-body" style={{ ...s.panelBody, margin: '4px 0 0' }}>{coming.sentence}</Text>
    </Section>
  )
}

export default function ReferralNews(p: ReferralNewsProps) {
  const groups = ORDER.map((k) => ({ k, lines: p.lines.filter((l) => l.kind === k) })).filter((g) => g.lines.length)
  return (
    <MaplLayout preheader={p.preheader} title={p.headline}>
      <Text style={s.eyebrow}>Referrals</Text>
      <Heading as="h1" style={s.hero} className="mapl-h1">{p.headline}.</Heading>
      <Text className="mapl-body" style={s.heroLead}>
        Hi {p.firstName}, here is what is new with the bookings made with your codes.
      </Text>

      {groups.map((g) => (
        <Section key={g.k} style={s.card}>
          <Section style={s.cardHeader}>
            <Heading as="h2" style={s.cardHeaderText}>{HEADINGS[g.k][g.lines.length === 1 ? 0 : 1]}</Heading>
          </Section>
          <Section style={{ padding: '4px 20px 8px' }}>
            <TripRows lines={g.lines} />
          </Section>
        </Section>
      ))}

      {p.coming && <ComingPanel coming={p.coming} />}

      <Section style={s.ctaWrap}>
        <Link href={p.pageUrl} className="mapl-cta-block" style={s.cta}>{p.coming?.needsAccount ? 'Add my Wise account' : 'See my referral page'}</Link>
      </Section>

      <Text className="mapl-note" style={{ ...s.note, marginTop: 20 }}>
        We write on a Monday only when there is news about bookings made with your codes. Questions? Reply to this email or write to{' '}
        <Link href={`mailto:${p.supportEmail}`} style={s.link}>{p.supportEmail}</Link>.
      </Text>
    </MaplLayout>
  )
}
