import { Heading, Section, Text, Row, Column } from '@react-email/components'
import { SITE_HOST, TIME_ZONE } from '../lib/region'
import { MaplLayout, maplStyles as s } from './_Layout'

export interface ContactMessageProps {
  name: string
  email: string
  subject: string
  message: string
  /** ISO timestamp of when the visitor hit submit */
  submittedAt: string
  /** Coarse origin for spam triage, IP / country if available */
  origin?: string | null
  /** Whether the visitor is being sent the automatic confirmation. */
  autoReply: boolean
}

/**
 * Internal "new contact" alert. The submitter's email is set as the
 * Resend `replyTo` so hitting Reply in the inbox goes straight back to
 * them, no copy/paste needed.
 */
export default function ContactMessage({
  name,
  email,
  subject,
  message,
  submittedAt,
  origin,
  autoReply,
}: ContactMessageProps) {
  // On Nassau's clock and labelled ("2:05 PM EST"), whatever zone the server runs in.
  const submittedPretty = new Date(submittedAt).toLocaleString('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })

  return (
    <MaplLayout preheader={`New contact form message from ${name}`}>
      <Text style={s.kicker}>New message</Text>
      <Heading style={s.heading}>{subject || 'Contact form submission'}</Heading>
      <Text style={s.heroLead}>
        {name} just sent a message through the {SITE_HOST} contact form. Hit
        Reply to write back, their address is set as this email&rsquo;s
        reply-to.
      </Text>

      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>From</Text>
        </Section>
        <Section style={s.cardBody}>
          <Row style={s.tableRow}>
            <Column><Text style={s.rowLabel}>Name</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.rowValueLong}>{name}</Text></Column>
          </Row>
          <Row style={s.tableRow}>
            <Column><Text style={s.rowLabel}>Email</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.rowValueLong}>{email}</Text></Column>
          </Row>
          <Row style={s.tableRow}>
            <Column><Text style={s.rowLabel}>Submitted</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.rowValue}>{submittedPretty}</Text></Column>
          </Row>
          {origin ? (
            <Row style={s.tableRow}>
              <Column><Text style={s.rowLabel}>Origin</Text></Column>
              <Column align="right" style={s.valueCell}><Text style={s.rowValueLong}>{origin}</Text></Column>
            </Row>
          ) : null}
        </Section>
      </Section>

      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Message</Text>
        </Section>
        <Section style={s.cardBody}>
          <Text style={{ ...s.body, whiteSpace: 'pre-wrap' }}>{message}</Text>
        </Section>
      </Section>

      <Text style={s.note}>
        {autoReply
          ? 'This is an internal alert, the visitor has already been sent an automated confirmation that we received their message.'
          : 'This is an internal alert. The visitor was not sent an automated confirmation, so they hear from us only if you reply.'}
      </Text>
    </MaplLayout>
  )
}
