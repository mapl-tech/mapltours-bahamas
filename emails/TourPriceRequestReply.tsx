import { Heading, Section, Text, Row, Column } from '@react-email/components'
import { MaplLayout, maplStyles as s } from './_Layout'
import { BRAND } from '@/lib/region'

export interface TourPriceRequestReplyProps {
  /** The tour, by our own title. */
  tour: string
  /** Where the guest typed they are staying, when it reads as a place name (lib/contact-spam replyHotel), else null. */
  place: string | null
  guests: number
}

export const TOUR_PRICE_REPLY_SUBJECT = `Your tour price is on its way, ${BRAND}`

/**
 * Sent to a guest who asked for a tour's price from outside our pickup area ("Staying elsewhere?" under a tour's price,
 * components/ElsewhereSheet). The promise is the sheet's own: a price by email within 24 hours, nothing booked. It says
 * back only our title, a count and a place that reads as one: the address is unverified (app/api/contact).
 */
export default function TourPriceRequestReply({ tour, place, guests }: TourPriceRequestReplyProps) {
  return (
    <MaplLayout preheader={`We will email you a price for ${tour}${place ? `, with pickup from ${place}` : ''}, within 24 hours.`}>
      <Text style={s.kicker}>Price request received</Text>
      <Heading style={s.heading}>We&rsquo;re working out your price.</Heading>
      <Text style={s.heroLead}>
        Thanks for asking. Our tours pick up in Nassau and on Paradise Island,
        so one of our team will work out a price from where you are staying and
        email it to you within 24 hours.
      </Text>

      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Your request</Text>
        </Section>
        <Section style={s.cardBody}>
          <Row style={s.tableRow}>
            <Column><Text style={s.rowLabel}>Tour</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.rowValueLong}>{tour}</Text></Column>
          </Row>
          {place ? (
            <Row style={s.tableRow}>
              <Column><Text style={{ ...s.rowLabel, whiteSpace: 'nowrap' }}>Pickup from</Text></Column>
              <Column align="right" style={s.valueCell}><Text style={s.rowValueLong}>{place}</Text></Column>
            </Row>
          ) : null}
          <Row style={s.tableRow}>
            <Column><Text style={s.rowLabel}>Guests</Text></Column>
            <Column align="right" style={s.valueCell}><Text style={s.rowValue}>{guests}</Text></Column>
          </Row>
        </Section>
      </Section>

      <Text style={{ ...s.body, marginTop: 24 }}>
        Nothing has been booked or charged. If you know the day you would like
        to go, reply with it and we&rsquo;ll check it is free.
      </Text>

      <Text style={{ ...s.body, marginTop: 12 }}>
        Going in the next day or two? Reply with <strong>URGENT</strong> in the
        subject line and we&rsquo;ll answer you first.
      </Text>

      <Text style={s.note}>
        This is an automated confirmation. Replies go to a real inbox read by
        the {BRAND} team.
      </Text>
    </MaplLayout>
  )
}
