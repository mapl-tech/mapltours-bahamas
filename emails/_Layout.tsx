import {
  Img,
  Html,
  Head,
  Body,
  Container,
  Section,
  Text,
  Link,
  Hr,
  Preview,
} from '@react-email/components'
import { BRAND, CONTACT_EMAIL, COUNTRY, HOME_CITY, SITE_HOST, SITE_ORIGIN } from '../lib/region'

/**
 * The shell every transactional email shares.
 *
 * Single-family system to match the site: DM Sans everywhere (with a graceful
 * system-sans fallback, since most mail clients will not load a web font).
 * Warm off-white surface, a hairline of the logo's gold as the only ornament,
 * and a near-black ink for a quiet, premium read. No serif, no filler.
 *
 * Every token key that older templates (video / reward / contact) consume is
 * preserved, so they inherit this look without edits.
 */

/* ── Palette ── */
const INK = '#1A1714' // primary text, warm near-black
const INK_SOFT = '#57534C' // secondary text
const MUTED = '#6E6A62' // notes / muted (kept ≥ AA on white)
const FAINT = '#6E6A62' // © line; AA on both paper (4.78:1) and card (5.38:1)
const BG = '#F4F1EB' // warm page ground
const CARD = '#FFFFFF'
const BORDER = '#E7E1D6' // warm hairline
const BORDER_SOFT = '#F1ECE3'
const FOOTER_BG = '#FAF8F3'

/**
 * The brand in an email, the site's own roles (app/globals.css) as the literals a mail client needs. A template that
 * needs a colour of its own takes it from here, never typed again (tests/unit/email-brand.spec.tsx).
 */
export const mailColors = {
  /** The logo's gold: the bar over every email and the short rule under the logo. A surface under `goldInk` or an ornament, never a word or a line that says something (1.6:1 on white). */
  gold: '#FFC72C',
  /** The only text colour on the gold: 10.1:1. */
  goldInk: '#10262B',
  /** Small labels, links and filled secondary buttons: 8.4:1 on white, and white on it the same. */
  deep: '#005566',
  /** The edge of a block that has something to say: 5.2:1 on white, 4.9:1 on the footer's paper. */
  aqua: '#00778B',
  /** A quiet ground of the brand's own behind ink or a deep aqua label (7.5:1), and its edge. */
  wash: '#EAF4F6',
  washEdge: '#C5DDE2',
  /** Success only (done, paid, a reward earned): 5.3:1 on white. */
  green: '#1D7A50',
  /** Waiting or held, and words a person must not miss (a clip in review, a guest's own request): 7.1:1 on white, 6.4:1 on its wash. */
  amber: '#7A4F00',
  amberWash: '#FBF1DC',
  amberEdge: '#EFDDB5',
} as const

interface MaplLayoutProps {
  preheader: string
  /** Opt-in: a <title>, and the message marked as an email landmark for
   *  screen readers (role article, roledescription email). Emails that do
   *  not pass it render exactly as before. */
  title?: string
  /** Opt-in: extra rules for the head, such as hover and keyboard-focus
   *  states. Emails that do not pass it render exactly as before. */
  headStyles?: string
  children: React.ReactNode
}

export function MaplLayout({ preheader, title, headStyles, children }: MaplLayoutProps) {
  const card = (
    <Container style={container} className="mapl-card">
      {/* Gold letterhead accent */}
      <Section style={accentBar} />

      {/* Wordmark band. The mark sits on its own white plate: the lettering is
          black, and on a transparent ground it vanishes when Gmail or Outlook
          darkens the card. On a light card the plate is invisible. 128x59 is
          the file's own ratio (384x178): any other height squashes it in
          Outlook and shifts the page when it loads. */}
      <Section style={brandBand} className="mapl-pad mapl-brand">
        <Img
          src={`${siteUrl()}/mapl-logo-email-plate.png`}
          alt={BRAND}
          width="128"
          height="59"
          style={brandLogo}
        />
        <Section style={brandRule} />
        <Text style={brandTagline}>{`Discover ${COUNTRY} beyond the resort`}</Text>
      </Section>

      {/* Body */}
      <Section style={bodyPad} className="mapl-pad mapl-pad-y">
        {children}
      </Section>

      {/* Footer */}
      <Hr style={hr} />
      <Section style={footerPad} className="mapl-pad mapl-foot">
        <Text style={footerLine}>
          {`${BRAND} · ${HOME_CITY} · Paradise\u00a0Island`}
        </Text>
        <Text style={footerLine}>
          <Link href={siteUrl()} style={footerLink}>
            {hostname()}
          </Link>
          {/* A line each on a phone (.mapl-foot a), where the dot would hang at the end of the first. */}
          <span className="mapl-dot">{' · '}</span>
          <Link href={`mailto:${supportEmail()}`} style={footerLink}>
            {supportEmail()}
          </Link>
        </Text>
        <Text style={footerLineMuted}>
          © {new Date().getFullYear()} {BRAND}. All rights reserved.
        </Text>
      </Section>
    </Container>
  )
  return (
    <Html lang="en">
      <Head>
        {title && <title>{title}</title>}
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light" />
        <style>{`
          @media (max-width: 480px) {
            /* The sheet itself, edge to edge. Never on a card inside it, which keeps its own border and corners. */
            .mapl-card {
              border-radius: 0 !important;
              border-left-width: 0 !important;
              border-right-width: 0 !important;
            }
            .mapl-pad { padding-left: 22px !important; padding-right: 22px !important; }
            .mapl-pad-y { padding-top: 28px !important; padding-bottom: 28px !important; }
            .mapl-h1 { font-size: 26px !important; line-height: 1.15 !important; }
            .mapl-h2 { font-size: 14px !important; }
            .mapl-stack-col { display: block !important; width: 100% !important; padding: 0 !important; }
            .mapl-stack-col + .mapl-stack-col { margin-top: 14px !important; text-align: left !important; }
            .mapl-item-img { width: 56px !important; height: 56px !important; }
            .mapl-foot a { display: block !important; }
            .mapl-dot { display: none !important; }
            /* Opt-in, for emails that use them: body copy at 16px on a phone,
               small print at 14px, and a call to action as wide as the column. */
            .mapl-body { font-size: 16px !important; line-height: 24px !important; }
            .mapl-note { font-size: 14px !important; line-height: 21px !important; }
            .mapl-cta-block { display: block !important; text-align: center !important; }
          }
        `}</style>
        {headStyles && <style>{headStyles}</style>}
      </Head>
      <Preview>{preheader}</Preview>
      <Body style={body}>
        {title
          ? <div role="article" aria-roledescription="email" aria-label={title} lang="en">{card}</div>
          : card}
      </Body>
    </Html>
  )
}

/** A few words that stay on one line: "One-way" broke after its hyphen, and "2 passengers" after its number. */
export function Whole({ children }: { children: React.ReactNode }) {
  return <span style={{ whiteSpace: 'nowrap' }}>{children}</span>
}

/** A cart line's facts ("Round-trip · 2 passengers") with the count beside its word, so a line never ends on the number. */
export const keepCount = (line: string) => line.replace(/ (passengers?|guests?)$/, '\u00a0$1')

/** "9:15 AM" on one line: at the end of a phone's line it was parted from its AM. */
export const keepClock = (when: string | null) => when?.replace(/ (AM|PM)\b/g, '\u00a0$1') ?? null

/** "February 20" on one line: the month was left at the end of one and its day began the next. */
export const keepDay = (text: string) => text.replace(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*) (?=\d{1,2}\b)/g, '$1\u00a0')

/** A booking reference inside a sentence, kept whole: a break after its hyphen left "MAPL-" at the end of one line and the rest on the next. */
export const Ref = Whole

/* ───────────────── Shared style tokens ───────────────── */

export const maplStyles = {
  /* Small label above the hero ("Sign in", "Referrals", "Trip details"), in the brand's deep aqua. */
  eyebrow: {
    margin: '0 0 12px',
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: '0.12em',
    textTransform: 'uppercase' as const,
    color: mailColors.deep,
  } as React.CSSProperties,
  /* The same label for a success only, e.g. "✓ Booking confirmed": green, as the site's own success colour. */
  eyebrowSuccess: {
    margin: '0 0 12px',
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: '0.12em',
    textTransform: 'uppercase' as const,
    color: mailColors.green,
  } as React.CSSProperties,
  /* Page-level headline above the order card. */
  hero: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontWeight: 700,
    fontSize: 30,
    lineHeight: 1.12,
    letterSpacing: '-0.022em',
    color: INK,
  } as React.CSSProperties,
  heroLead: {
    margin: '12px 0 0',
    fontFamily: SYSTEM_SANS(),
    fontSize: 15,
    lineHeight: 1.6,
    color: INK_SOFT,
  } as React.CSSProperties,
  /* Section header, small uppercase label above each card. */
  sectionLabel: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: '0.12em',
    textTransform: 'uppercase' as const,
    color: MUTED,
  },
  /* The white card surface used by every section block. */
  card: {
    margin: '18px 0 0',
    padding: 0,
    background: CARD,
    border: `1px solid ${BORDER}`,
    borderRadius: 12,
    overflow: 'hidden',
  } as React.CSSProperties,
  cardHeader: {
    padding: '13px 20px',
    borderBottom: `1px solid ${BORDER_SOFT}`,
    background: '#FCFBF8',
  } as React.CSSProperties,
  /* Also rendered as an h2, so it carries Text's line height itself. */
  cardHeaderText: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    lineHeight: '24px',
    fontWeight: 700,
    letterSpacing: '0.12em',
    textTransform: 'uppercase' as const,
    color: MUTED,
  } as React.CSSProperties,
  cardBody: {
    padding: '18px 20px',
  } as React.CSSProperties,
  /* Stronger card body padding for hero summary blocks. */
  cardBodyLg: {
    padding: '22px 20px',
  } as React.CSSProperties,
  /* Body copy inside cards. */
  body: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 14,
    lineHeight: 1.55,
    color: INK,
  } as React.CSSProperties,
  bodyMuted: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    lineHeight: 1.55,
    color: MUTED,
  } as React.CSSProperties,
  /* A label and its value on one line: a Row (a table), the value in a right-aligned Column. Never display: flex on it.
     On a table that pulls both cells to the left ("Amount paid$108.00"), and Outlook ignores it anywhere. */
  tableRow: {
    width: '100%',
    margin: '0 0 8px',
  } as React.CSSProperties,
  /* The Column a value sits in: never flush against a label that fills the line. */
  valueCell: {
    paddingLeft: 12,
  } as React.CSSProperties,
  rowLabel: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 14,
    color: INK_SOFT,
  } as React.CSSProperties,
  rowValue: {
    margin: 0,
    fontFamily: SYSTEM_MONO_NUM(),
    fontSize: 14,
    color: INK,
    fontVariantNumeric: 'tabular-nums' as const,
  } as React.CSSProperties,
  /* The same for an address or a place, which may be longer than a phone is wide: it breaks rather than widening the
     email. Never for an amount, which must stay whole. */
  rowValueLong: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 14,
    lineHeight: 1.45,
    color: INK,
    wordBreak: 'break-word' as const,
  } as React.CSSProperties,
  /* The total under them: the same kind of Row, with a rule above and a heavier label and figure. */
  totalTableRow: {
    width: '100%',
    paddingTop: 14,
    marginTop: 14,
    borderTop: `1px solid ${BORDER_SOFT}`,
  } as React.CSSProperties,
  totalLabel: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 15,
    fontWeight: 600,
    color: INK,
  } as React.CSSProperties,
  totalValue: {
    margin: 0,
    fontFamily: SYSTEM_MONO_NUM(),
    fontSize: 23,
    fontWeight: 800,
    letterSpacing: '-0.015em',
    color: INK,
    fontVariantNumeric: 'tabular-nums' as const,
  } as React.CSSProperties,
  /* Booking-reference pill. */
  refPill: {
    display: 'inline-block',
    padding: '9px 15px',
    background: '#FCFBF8',
    border: `1px solid ${BORDER}`,
    borderRadius: 8,
    fontFamily: SYSTEM_MONO(),
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: '0.06em',
    color: INK,
  } as React.CSSProperties,
  /* Primary call-to-action: the site's one action, the logo's gold with dark ink (10.1:1), as on every Book button and
     the contact signature (the owner, Dec 20 2026: "make sure the emails are branded as well"). The family's emails
     drew it near-black; never white words on the gold. */
  ctaWrap: {
    margin: '20px 0 4px',
  } as React.CSSProperties,
  cta: {
    display: 'inline-block',
    padding: '14px 30px',
    background: mailColors.gold,
    color: mailColors.goldInk,
    borderRadius: 9999,
    textDecoration: 'none',
    fontWeight: 700,
    fontSize: 14,
    fontFamily: SYSTEM_SANS(),
    letterSpacing: '-0.005em',
  } as React.CSSProperties,
  /* A link in running text, in the brand's deep aqua and underlined. Every Link is given a colour: the component's own
     default is a bright blue that is nobody's brand (tests/unit/email-brand.spec.tsx). Most of them are our own
     address, one long word: on a 320px phone, in a list inside a card, it breaks rather than widening the email. */
  link: {
    color: mailColors.deep,
    textDecoration: 'underline',
    overflowWrap: 'anywhere',
    wordBreak: 'break-word',
  } as React.CSSProperties,
  /* A few steps or reminders: a real list, so screen readers count them. */
  steps: {
    margin: 0,
    padding: '0 0 0 18px',
  } as React.CSSProperties,
  step: {
    margin: '6px 0 0',
    fontFamily: SYSTEM_SANS(),
    fontSize: 14,
    lineHeight: 1.55,
    color: INK,
  } as React.CSSProperties,
  /* Footnote inside cards. */
  note: {
    margin: '14px 0 0',
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    color: MUTED,
    lineHeight: 1.5,
  } as React.CSSProperties,
  /* Highlighted "special requests" block. */
  highlightCardHeader: {
    padding: '13px 20px',
    borderBottom: `1px solid ${mailColors.amberEdge}`,
    background: mailColors.amberWash,
  } as React.CSSProperties,
  highlightCardHeaderText: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: '0.1em',
    textTransform: 'uppercase' as const,
    color: mailColors.amber,
  } as React.CSSProperties,

  /* ──────────────────────────────────────────────────────────
     Legacy token aliases, kept so the video / reward / contact
     templates continue to compile. Mapped onto the tokens above
     so those emails match the refreshed receipts.
     ────────────────────────────────────────────────────────── */
  /* The label over these emails' headings: deep aqua like `eyebrow`. A template that reports a success says so itself. */
  kicker: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: '0.12em',
    textTransform: 'uppercase' as const,
    color: mailColors.deep,
  } as React.CSSProperties,
  heading: {
    margin: '8px 0 14px',
    fontFamily: SYSTEM_SANS(),
    fontWeight: 700,
    fontSize: 30,
    lineHeight: 1.12,
    letterSpacing: '-0.022em',
    color: INK,
  } as React.CSSProperties,
  panel: {
    margin: '18px 0 0',
    padding: '16px 18px',
    background: '#FCFBF8',
    border: `1px solid ${BORDER_SOFT}`,
    borderRadius: 12,
  } as React.CSSProperties,
  panelKicker: {
    margin: 0,
    fontFamily: SYSTEM_SANS(),
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: '0.12em',
    textTransform: 'uppercase' as const,
    color: MUTED,
  } as React.CSSProperties,
  panelBody: {
    margin: '8px 0 0',
    fontFamily: SYSTEM_SANS(),
    fontSize: 14,
    lineHeight: 1.55,
    color: INK,
  } as React.CSSProperties,
  codePill: {
    display: 'inline-block',
    padding: '11px 17px',
    background: '#FCFBF8',
    border: `1px solid ${BORDER}`,
    borderRadius: 8,
    fontFamily: SYSTEM_MONO(),
    fontSize: 16,
    fontWeight: 700,
    letterSpacing: '0.08em',
    color: INK,
  } as React.CSSProperties,
  ctaGhost: {
    display: 'inline-block',
    padding: '12px 26px',
    background: '#FFFFFF',
    color: INK,
    border: `1px solid ${BORDER}`,
    borderRadius: 9999,
    textDecoration: 'none',
    fontWeight: 600,
    fontSize: 14,
    fontFamily: SYSTEM_SANS(),
  } as React.CSSProperties,
  footnote: {
    marginTop: 22,
    fontSize: 13,
    color: MUTED,
    textAlign: 'center' as const,
    lineHeight: 1.55,
    fontFamily: SYSTEM_SANS(),
  } as React.CSSProperties,
}

/* ───────────────── Internal styles ───────────────── */

const body: React.CSSProperties = {
  margin: 0,
  padding: 0,
  background: BG,
  fontFamily: SYSTEM_SANS(),
  color: INK,
  WebkitFontSmoothing: 'antialiased',
}

const container: React.CSSProperties = {
  width: '100%',
  maxWidth: 600,
  margin: '28px auto',
  background: CARD,
  border: `1px solid ${BORDER}`,
  borderRadius: 14,
  overflow: 'hidden',
}

const accentBar: React.CSSProperties = {
  height: 3,
  background: mailColors.gold,
  fontSize: 13,
  lineHeight: '3px',
}

const brandBand: React.CSSProperties = {
  padding: '26px 32px 22px',
  borderBottom: `1px solid ${BORDER_SOFT}`,
  background: CARD,
}

const brandLogo: React.CSSProperties = {
  display: 'block',
  width: 128,
  height: 'auto',
  border: 0,
  // Outlook ignores CSS width on images without this.
  maxWidth: '100%',
}

const brandRule: React.CSSProperties = {
  height: 2,
  width: 34,
  background: mailColors.gold,
  margin: '10px 0 0',
  fontSize: 13,
  lineHeight: '2px',
}

const brandTagline: React.CSSProperties = {
  margin: '10px 0 0',
  fontFamily: SYSTEM_SANS(),
  fontStyle: 'italic',
  fontSize: 13,
  color: MUTED,
}

const bodyPad: React.CSSProperties = {
  // The foot leaves room under a closing note, which has no margin of its own: at 10px its last line sat on the footer.
  padding: '34px 32px 24px',
}

const hr: React.CSSProperties = {
  borderColor: BORDER_SOFT,
  margin: 0,
}

const footerPad: React.CSSProperties = {
  padding: '26px 32px 30px',
  textAlign: 'center' as const,
  background: FOOTER_BG,
}

const footerLine: React.CSSProperties = {
  margin: '0 0 6px',
  fontFamily: SYSTEM_SANS(),
  fontSize: 13,
  color: INK_SOFT,
  lineHeight: 1.5,
}

const footerLineMuted: React.CSSProperties = {
  margin: '6px 0 0',
  fontFamily: SYSTEM_SANS(),
  fontSize: 13,
  color: FAINT,
  lineHeight: 1.5,
}

const footerLink: React.CSSProperties = {
  color: mailColors.deep,
  textDecoration: 'none',
  fontWeight: 500,
  // A tap target, not a word: 44px tall on a phone.
  display: 'inline-block',
  padding: '14px 2px',
}

/* ───────────────── Helpers ───────────────── */

function SYSTEM_SANS(): string {
  // 'DM Sans' first to match the site; graceful system-sans fallback for the
  // many clients that will not load a web font.
  return "'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
}

function SYSTEM_MONO(): string {
  return "'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
}

/** Sans with tabular numerals, used for prices so columns align. */
function SYSTEM_MONO_NUM(): string {
  return SYSTEM_SANS()
}

/**
 * The site's address for every link and image in an email, always https for
 * the live site, whatever NEXT_PUBLIC_SITE_URL says: an http address answers
 * an image with a redirect some mail clients will not follow, and the header
 * logo then shows as a broken image. A local address keeps its scheme.
 */
export function siteUrl(): string {
  const url = process.env.NEXT_PUBLIC_SITE_URL ?? SITE_ORIGIN
  return /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url) ? url : url.replace(/^http:\/\//, 'https://')
}

export function supportEmail(): string {
  return process.env.EMAIL_SUPPORT ?? CONTACT_EMAIL
}

function hostname(): string {
  try {
    return new URL(siteUrl()).hostname.replace(/^www\./, '')
  } catch {
    return SITE_HOST
  }
}
