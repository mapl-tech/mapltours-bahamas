import { Heading, Text, Section, Link } from '@react-email/components'
import { MaplLayout, Ref, maplStyles as s } from './_Layout'
import { AIRPORT_TIME_MIN, leadWords } from '../lib/booking-window'
import { COUNTRY, TIME_LABEL } from '../lib/region'
import { partyFooter, signName } from '../lib/travel-party'

/**
 * Sent to the guest on the DAY of a transfer, once the driver is assigned, or a few hours before the ride if nobody has
 * been named by then (lib/dayof-rules sendsWithoutDriver).
 *
 * The confirmation email (TransferConfirmed) is sent at booking, often weeks
 * earlier, and by the day of travel a guest is on a plane with no itinerary to
 * hand. This one answers only what matters in the next few hours: who is
 * meeting me, what do they look like, where do I find them, and who do I
 * message if I cannot. Everything else is deliberately left out.
 *
 * Driver fields come from the dispatch console; when a detail has not been
 * recorded yet the email says so plainly rather than printing a blank. With
 * nobody named it says that once, promises the details, and never points at a
 * number or a vehicle that is not there.
 */

export interface TransferDayOfProps {
  bookingRef: string
  firstName: string | null
  /** 'arrival' = airport pickup, 'departure' = the pickup in town for the flight home. */
  leg: 'arrival' | 'departure'
  /** What the town end is: a hotel (or villa), or the cruise port (lib/airport-transfers endWord). Absent reads as a hotel. */
  townEnd?: 'hotel' | 'port'
  /** Pretty local-time string, already formatted by the caller. */
  whenLabel: string
  /** 'Today' or 'Tomorrow'. Dawn pickups are mailed the evening before, so the
   *  copy must not assert "today" without being told it is true. */
  dayLabel: 'Today' | 'Tomorrow'
  /** Where the driver meets them. */
  pickupLabel: string
  dropoffLabel: string
  flight: string | null
  passengers: number
  driverName: string | null
  driverPhone: string | null
  driverVehicle: string | null
  driverPlate: string | null
  supportEmail: string
  /**
   * Set for a travel party member's copy (lib/travel-party): no first-name
   * greeting, the driver waits with the booker's name, and it ends with why it
   * came and a link to stop these emails.
   */
  party?: { addedBy: string | null; stopUrl: string }
}

/** Numbered steps as a real list: the order carries meaning, so it is marked
 *  up as a sequence rather than faked with "1." in the copy. */
const stepList: React.CSSProperties = {
  margin: 0,
  paddingLeft: 20,
  color: '#57534C',
  fontSize: 14,
  lineHeight: 1.6,
}
const stepItem: React.CSSProperties = { margin: '0 0 8px' }

function Row({ label, value }: { label: string; value: string }) {
  return (
    <Section style={{ padding: '9px 0', borderBottom: '1px solid #f0f0f0' }}>
      <Text style={{ ...s.sectionLabel, margin: 0 }}>{label}</Text>
      <Text style={{ ...s.body, margin: '3px 0 0', fontWeight: 600 }}>{value}</Text>
    </Section>
  )
}

export default function TransferDayOf(props: TransferDayOfProps) {
  const {
    bookingRef, firstName, leg, townEnd = 'hotel', whenLabel, dayLabel, pickupLabel, dropoffLabel,
    flight, passengers, driverName, driverPhone, driverVehicle, driverPlate,
    supportEmail, party,
  } = props
  // The name the driver waits with: on a party member's copy the booker's, not theirs.
  const sign = party ? signName(party.addedBy) : 'your name'
  const atPort = townEnd === 'port'
  // Name the driver where we have it; never assume a pronoun for them.
  const named = !!driverName?.trim()
  const driver = driverName?.trim() || 'your driver'
  // "Marcus Rolle, your driver, will be waiting" when named; plain otherwise.
  const driverIntro = driverName?.trim() ? `${driverName.trim()}, your driver,` : 'Your driver'
  const isToday = dayLabel === 'Today'
  const name = firstName?.trim() || 'there'
  const isArrival = leg === 'arrival'
  const waLink = driverPhone
    ? `https://wa.me/${driverPhone.replace(/[^\d]/g, '')}`
    : null

  return (
    <MaplLayout preheader={`${dayLabel}: your ${named ? 'driver' : isArrival ? 'airport pickup' : 'ride to the airport'}, ${whenLabel} · ${bookingRef}`}>
      <Text style={s.eyebrow}>{dayLabel} · {isArrival ? 'Airport pickup' : 'Departure pickup'}</Text>
      <Heading as="h1" style={s.hero} className="mapl-h1">
        {party
          ? (isArrival ? (isToday ? `Welcome to ${COUNTRY}.` : 'See you tomorrow.') : 'Safe travels.')
          : isArrival
            ? (isToday ? `Welcome to ${COUNTRY}, ${name}.` : `See you tomorrow, ${name}.`)
            : `Safe travels, ${name}.`}
      </Heading>
      <Text style={s.heroLead}>
        {isArrival
          ? `${driverIntro} will be waiting at arrivals with ${sign}. Take your time through immigration, bags and customs${flight ? ': we watch your flight, so your driver already knows if it lands early or late' : ', your driver will be there'}.`
          : `${driverIntro} will be waiting outside ${atPort ? 'the cruise port' : 'your hotel'} ${isToday ? 'today' : 'tomorrow'} at the time below, ready to take you to the airport for your flight.`}
      </Text>

      <Section style={{ margin: '20px 0 0' }}>
        <span style={s.refPill}>{bookingRef}</span>
      </Section>

      {/* The one thing they need at a glance */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>Your driver</Text>
        </Section>
        <Section style={s.cardBody}>
          {named ? (
            <>
              <Row label="Name" value={driverName as string} />
              <Row label="Vehicle" value={driverVehicle || 'Being confirmed'} />
              <Row label="License plate" value={driverPlate || 'Being confirmed'} />
            </>
          ) : (
            <Text style={{ ...s.body, margin: 0 }}>
              We are confirming who is driving you, and will email you their name, number, vehicle and plate. Your ride is
              booked, and there is nothing you need to do.
            </Text>
          )}
          {named && driverPhone && (
            <Section style={{ padding: '9px 0' }}>
              <Text style={{ ...s.sectionLabel, margin: 0 }}>Driver WhatsApp</Text>
              <Text style={{ ...s.body, margin: '3px 0 0', fontWeight: 600 }}>
                {waLink ? <Link href={waLink} style={s.link}>{driverPhone}</Link> : driverPhone}
              </Text>
            </Section>
          )}
        </Section>
      </Section>

      {/* The run itself */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>{isArrival ? 'Your pickup' : 'Your departure'}</Text>
        </Section>
        <Section style={s.cardBody}>
          <Row label={isArrival ? 'Flight lands' : atPort ? 'Port pickup' : 'Hotel pickup'} value={`${whenLabel} ${TIME_LABEL}`} />
          <Row label="Pick up" value={pickupLabel} />
          <Row label="Drop off" value={dropoffLabel} />
          {flight && <Row label="Flight" value={flight.toUpperCase()} />}
          <Section style={{ padding: '9px 0' }}>
            <Text style={{ ...s.sectionLabel, margin: 0 }}>Passengers</Text>
            <Text style={{ ...s.body, margin: '3px 0 0', fontWeight: 600 }}>{passengers}</Text>
          </Section>
        </Section>
      </Section>

      {/* What to do on the ground */}
      <Section style={s.card}>
        <Section style={s.cardHeader}>
          <Text style={s.cardHeaderText}>{isArrival ? 'When you land' : 'Before you go'}</Text>
        </Section>
        <Section style={s.cardBody}>
          <ol style={stepList}>
            {(isArrival
              ? [
                  flight
                    ? <>Clear immigration, collect your bags and go through customs. No rush, we are tracking the flight.</>
                    : <>Clear immigration, collect your bags and go through customs. No rush.</>,
                  <>Walk out through the arrivals doors.</>,
                  <>Your driver is waiting there with <strong>{sign}</strong>.</>,
                  named && driverPhone
                    ? <>If you do not see each other within a few minutes, message {driver} on WhatsApp above, or reply to this email and we will call the driver for you.</>
                    : <>If you do not see each other within a few minutes, reply to this email and we will call the driver for you.</>,
                ]
              : [
                  atPort
                    ? <>Be ready a few minutes before the pickup time above.</>
                    : <>Be in the lobby a few minutes before the pickup time above.</>,
                  named && driverVehicle
                    ? <>Your driver will be waiting in the vehicle listed above.</>
                    : <>Your driver will be waiting outside.</>,
                  <>Flights to the United States clear US customs in Nassau, before you board, so the airport asks for {leadWords(AIRPORT_TIME_MIN)}.</>,
                  <>If anything changes with your flight or your plans, reply to this email and we will let your driver know and adjust the pickup for you.</>,
                ]
            ).map((step, i) => (
              <li key={i} style={stepItem}>{step}</li>
            ))}
          </ol>
        </Section>
      </Section>

      <Text style={s.note}>
        Anything at all, reply to this email or write to {supportEmail} and a
        person will answer. Booking reference <Ref>{bookingRef}</Ref>.
      </Text>
      {party && (
        <Text style={s.note}>
          {partyFooter(party.addedBy)}{' '}
          <Link href={party.stopUrl} style={s.link}>Stop these emails</Link>
        </Text>
      )}
    </MaplLayout>
  )
}
