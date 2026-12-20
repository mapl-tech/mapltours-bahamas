import {
  Button,
  Column,
  Heading,
  Hr,
  Link,
  Row,
  Section,
  Text,
} from '@react-email/components'
import { MaplLayout, keepDay, maplStyles as s, mailColors } from './_Layout'
import { BRAND } from '../lib/region'
import { reviewSiteOf, type ReviewSite, type TransferLegs } from '../lib/review-request'
import { partyFooter } from '../lib/travel-party'

export interface ReviewRequestProps {
  bookingRef: string
  firstName: string | null
  /** Transfer vs tour wording. Changes the verbs and the writing prompts. */
  isTransfer: boolean
  /** Transfers only: which way the ride ran. Absent reads as a round trip, the
   *  wording this email has always had. */
  legs?: TransferLegs
  /** Hotel for a transfer, tour name for a tour. e.g. "Grand Hyatt Baha Mar" */
  tripLabel: string
  /** Tours only: the tour as a sentence names it, "the Nassau Sightseeing Tour" (lib/review-request describeForReview). */
  tourWords?: string
  /** Already formatted by the caller. e.g. "August 15 to August 25" */
  tripDates: string
  /** The write-a-review link (REVIEW_URL). The email names the site it is on
   *  (reviewSiteOf): Tripadvisor, Google, or no site for any other. */
  reviewUrl: string
  supportEmail: string
  /**
   * A travel party member's copy (lib/travel-party): the same letter, sent to
   * someone the booker added, so no first name (we have none), and it ends
   * with why it came and a link to stop these emails.
   */
  party?: { addedBy: string | null; stopUrl: string }
}

/* The words a ride is told in, by which way it ran. "To and from", "got home"
   and "walked out of arrivals" assume the guest rode both ways; a one-way guest
   read them as a mail merge that did not know what they had booked. */
const HOME_WISH =
  'We hope it went smoothly and that you got home easily. The bag is probably still open on the floor with sand in it.'
// The review lands a day after they land, so a guest who rode in is mid-trip.
const SETTLED_WISH =
  'We hope it went smoothly and that you are settled in. The bags are probably still half unpacked on the floor.'
const ARRIVAL_WORRY =
  'The person booking next is standing in a different airport, on a phone, working out whether someone will really be there when they land.'
const DEPARTURE_WORRY =
  'The person booking next is sitting at home, on a phone, working out whether a driver will really be at the hotel in time for their flight.'
// A tour guest took no flight with us, and may have come off a ship: no hotel,
// no "got home easily", and nobody "standing in a different airport".
const TOUR_WISH =
  'We hope it was a good one, and that the ride back was an easy one.'
const TOUR_WORRY =
  'The person booking next is on a phone right now, working out whether a few hours out with us are worth the money.'
const ARRIVAL_PROMPTS =
  'Whether the driver was standing there when you walked out of arrivals. Whether the car was clean and comfortable. Whether you got to the door without drama.'
const DEPARTURE_PROMPTS =
  'Whether the driver was waiting when you came out. Whether the car was clean and comfortable. Whether you got to the airport without drama.'
const TOUR_PROMPTS =
  'Where your driver took you. What you would tell a friend to stop for. Whether it was worth what you paid.'

function transferWords(label: string, dates: string, legs: TransferLegs) {
  if (legs === 'arrival') {
    return {
      sentence: `We drove you from the airport to ${label}, ${dates}.`,
      wish: SETTLED_WISH,
      worry: ARRIVAL_WORRY,
      prompts: ARRIVAL_PROMPTS,
    }
  }
  if (legs === 'departure') {
    return {
      sentence: `We drove you from ${label} to the airport, ${dates}.`,
      wish: HOME_WISH,
      worry: DEPARTURE_WORRY,
      prompts: DEPARTURE_PROMPTS,
    }
  }
  return {
    sentence: `We drove you to and from ${label}, ${dates}.`,
    wish: HOME_WISH,
    worry: ARRIVAL_WORRY,
    prompts: ARRIVAL_PROMPTS,
  }
}

/* What the email says about the review site, by the site its link is on, so a
   guest is never told one site and sent to another. REVIEW_URL is the brand's
   own listing on Tripadvisor or Google, once one is open; a link to any other
   site is named by neither. */
const SITE_WORDS: Record<ReviewSite | 'any', { preheader: string; button: string; signIn: string }> = {
  Tripadvisor: {
    preheader: 'Two minutes on Tripadvisor, if you have them. And a real reply line if anything fell short.',
    button: 'Write a review on Tripadvisor',
    signIn: 'Tripadvisor will ask you to sign in or make an account first, which is the slow part, not the writing.',
  },
  Google: {
    preheader: 'Two minutes on Google, if you have them. And a real reply line if anything fell short.',
    button: 'Write a review on Google',
    signIn: 'The button opens the review box on our Google listing, and Google asks you to sign in first if you aren’t already.',
  },
  any: {
    preheader: 'Two minutes for a review, if you have them. And a real reply line if anything fell short.',
    button: 'Write a review',
    signIn: '',
  },
}

/**
 * Sent once, the day after a trip finishes, asking for a review on the site
 * its link is on (REVIEW_URL): the brand's Tripadvisor or Google listing.
 * Nothing goes while REVIEW_URL is unset, as it is until a listing is open.
 *
 * SHAPE: a quiet letter. One headline, three short paragraphs, one button, and
 * a single tinted block for the private route. No recap card, because a
 * booking-reference table at the top of a favour reads as a receipt and trains
 * the eye to skim. The trip is named in the lead sentence instead, which does
 * the recall job in nine words and costs no surface. Booking reference is
 * stamped at the foot where an admin aid belongs.
 *
 * COMPLIANCE, built into the copy rather than bolted on:
 *
 * 1. Tripadvisor and Google both prohibit incentivised reviews. Nothing is
 *    offered in return (no discount, no prize draw, and the tests refuse those
 *    words). No deadline, no reminder sequence, no second ask.
 *
 * 2. The ask is UNCONDITIONAL. It never says "if you enjoyed it, review us",
 *    which is review gating wearing a polite face (both sites forbid
 *    soliciting only the positive reviews), and it never routes people by
 *    sentiment. Everyone is asked, and the text invites the honest middling
 *    review by name.
 *
 * 3. The private route is offered ON TOP of the review, never instead of it,
 *    and says so explicitly. It gets real weight (16px copy, one step above
 *    body, plus a tinted block and an aqua edge) because a new listing has no
 *    reviews: until there is a body of them, one bad review IS the
 *    public rating, so an unhappy guest needs a human door they can actually
 *    see. The mailto is prefilled with the booking reference so a complaint
 *    arrives threaded and identifiable.
 *
 * HOUSE RULES OBSERVED:
 *  - No em dashes anywhere in the copy. Comma, full stop, or restructure.
 *  - Colour is spent ONCE in the body, on the edge of the escape block, in the
 *    brand's aqua: that edge says "read this", and the gold is too pale on
 *    white to say anything. The shell's letterhead already carries the 34x2
 *    brandRule, so repeating that rule here reads as a stutter.
 *  - The escape block deliberately does NOT carry className="mapl-card": the
 *    shell's own media query sets border-left-width: 0 !important under 480px,
 *    which would delete the one piece of colour in the body on phones, where
 *    most of this mail is opened.
 *  - The review link is never printed as visible link text. Tripadvisor's
 *    run 80 to 150 characters and will either wrap over three lines or, in
 *    the Outlook Word engine (no word-break support), force horizontal
 *    overflow.
 *  - No images beyond the shell logo, so the email is 100 percent readable
 *    with images blocked.
 */
export default function ReviewRequest({
  bookingRef,
  firstName,
  isTransfer,
  legs,
  tripLabel,
  tourWords,
  tripDates,
  reviewUrl,
  supportEmail,
  party,
}: ReviewRequestProps) {
  const name = firstName?.trim()
  const site = SITE_WORDS[reviewSiteOf(reviewUrl) ?? 'any']

  // Built as one string, not adjacent JSX nodes: a newline between nodes
  // renders as a space, which would print "with us , Sanjay."
  const headline =
    (isTransfer
      ? 'Thanks for riding with us'
      : 'Thanks for seeing Nassau with us') + (name ? `, ${name}.` : '.')

  // Names the trip in the lead instead of in a card, and tells a ride as the
  // ride it was. Writing prompts are the conversion mechanism: blank-page
  // paralysis kills more reviews than apathy does.
  const words = isTransfer
    ? transferWords(tripLabel, keepDay(tripDates), legs ?? 'both')
    : {
        sentence: `We took you out on ${tourWords ?? tripLabel}, ${keepDay(tripDates)}.`,
        wish: TOUR_WISH,
        worry: TOUR_WORRY,
        prompts: TOUR_PROMPTS,
      }

  // A guest who only rode in is mid-holiday when this lands, a day after they
  // landed: it is the day after their ride, and their trip is not over.
  const after = isTransfer && legs === 'arrival' ? 'ride' : 'trip'

  const mailto = `mailto:${supportEmail}?subject=${encodeURIComponent(
    `${bookingRef}: something fell short`,
  )}`

  return (
    <MaplLayout preheader={site.preheader}>
      <Text style={s.sectionLabel}>One thing</Text>

      <Heading as="h1" style={heroTight} className="mapl-h1">
        {headline}
      </Heading>

      <Text style={lead}>
        {words.sentence} {words.wish}
      </Text>

      <Text style={para}>
        If you have two minutes, we&rsquo;d be glad if you told people how it
        went. {words.worry} Nothing we write answers that. You can.{' '}
        {words.prompts}
      </Text>

      <Section style={s.ctaWrap}>
        <Button href={reviewUrl} style={reviewCta}>
          {site.button}
        </Button>
      </Section>

      <Text style={micro}>
        {`About two minutes to write.${site.signIn ? ` ${site.signIn}` : ''}`} If the
        button doesn&rsquo;t work,{' '}
        <Link href={reviewUrl} style={inlineLink}>
          this link
        </Link>{' '}
        goes to the same place.
      </Text>

      <Hr style={divider} />

      <Text style={s.sectionLabel}>If anything fell short</Text>

      {/* The one place colour is spent in the body. No mapl-card class, or the
          shell's mobile rule would strip the edge on phones. */}
      <Section style={escapeBlock}>
        <Text style={escapeCopy}>
          Reply to this email and tell us. It lands in our inbox,
          a person reads it, and we&rsquo;d rather hear it from you and put it
          right. You can also write to{' '}
          <Link href={mailto} style={inlineLink}>
            {supportEmail}
          </Link>
          {'.'}
        </Text>

        <Text style={escapeNote}>
          That isn&rsquo;t us steering you away from the listing. Leave the
          review as well, and say the same thing in it.
        </Text>
      </Section>

      <Text style={signoff}>
        Thanks for coming.
        <br />
        {BRAND}
      </Text>

      <Hr style={metaDivider} />

      <Row>
        <Column style={metaLeftCol}>
          <Text style={metaText}>{tripLabel}</Text>
        </Column>
        <Column style={metaRightCol} align="right">
          <Text style={metaTextRight}>{bookingRef}</Text>
        </Column>
      </Row>

      <Text style={s.footnote}>
        {`You get this once, the day after your ${after}. We will not chase you about it.`}
      </Text>
      {party && (
        <Text style={s.footnote}>
          {partyFooter(party.addedBy)}{' '}
          <Link href={party.stopUrl} style={inlineLink}>Stop these emails</Link>
        </Text>
      )}
    </MaplLayout>
  )
}

/* ───────────────── Local styles ─────────────────
   The layout's inks and hairlines, mirrored: it exports its brand colours
   (mailColors) and its styles, not these. */

const INK = '#1A1714'
const INK_SOFT = '#57534C'
const MUTED = '#6E6A62'
const BORDER = '#E7E1D6'
const BORDER_SOFT = '#F1ECE3'
const FOOTER_BG = '#FAF8F3'

/* No maxWidth: the Outlook Word engine ignores it on a heading, so relying on
   it for the line break would give two different headlines across clients. */
const heroTight: React.CSSProperties = {
  ...s.hero,
  margin: '10px 0 0',
}

const lead: React.CSSProperties = {
  ...s.heroLead,
  margin: '20px 0 0',
  fontSize: 16,
  lineHeight: 1.62,
  color: INK_SOFT,
}

const para: React.CSSProperties = {
  ...s.body,
  margin: '18px 0 0',
  fontSize: 15,
  lineHeight: 1.68,
  color: INK,
}

/* 16px vertical padding keeps the tap target above 48px on a phone. */
const reviewCta: React.CSSProperties = {
  ...s.cta,
  padding: '16px 30px',
  fontSize: 15,
  color: '#FFFFFF',
}

const micro: React.CSSProperties = {
  ...s.bodyMuted,
  margin: '14px 0 0',
  color: MUTED,
}

/* Explicit colour on every link. Several clients default anchors to blue. */
const inlineLink: React.CSSProperties = {
  ...s.link,
  fontWeight: 500,
}

const divider: React.CSSProperties = {
  borderColor: BORDER_SOFT,
  margin: '34px 0 22px',
}

const escapeBlock: React.CSSProperties = {
  margin: '12px 0 0',
  padding: '18px 20px',
  background: FOOTER_BG,
  border: `1px solid ${BORDER}`,
  borderLeft: `3px solid ${mailColors.aqua}`,
  borderRadius: 12,
}

/* One step larger than body copy: the private route carries real weight. */
const escapeCopy: React.CSSProperties = {
  ...s.body,
  margin: 0,
  fontSize: 16,
  lineHeight: 1.62,
  color: INK,
}

const escapeNote: React.CSSProperties = {
  ...s.bodyMuted,
  margin: '12px 0 0',
  color: MUTED,
}

const signoff: React.CSSProperties = {
  ...s.body,
  margin: '30px 0 0',
  fontSize: 15,
  lineHeight: 1.7,
  color: INK,
}

const metaDivider: React.CSSProperties = {
  borderColor: BORDER_SOFT,
  margin: '28px 0 14px',
}

const metaLeftCol: React.CSSProperties = {
  width: '58%',
  verticalAlign: 'top',
}

const metaRightCol: React.CSSProperties = {
  width: '42%',
  verticalAlign: 'top',
}

const metaText: React.CSSProperties = {
  ...s.bodyMuted,
  margin: 0,
  fontSize: 12,
  color: MUTED,
}

const metaTextRight: React.CSSProperties = {
  ...s.bodyMuted,
  margin: 0,
  fontSize: 12,
  color: MUTED,
  textAlign: 'right' as const,
  letterSpacing: '0.04em',
}
