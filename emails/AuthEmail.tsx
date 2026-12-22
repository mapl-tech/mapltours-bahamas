import { createElement } from 'react'
import { Button, Heading, Text, Link, Section } from '@react-email/components'
import { render } from '@react-email/render'
import { MaplLayout, maplStyles as s } from './_Layout'
import { BRAND, CONTACT_EMAIL, SITE_ORIGIN } from '../lib/region'

/**
 * The three emails Supabase Auth sends for this site: the sign-up confirmation (also sent when a guest claims the
 * account a booking made), the sign-in link, and the password reset, in the same layout as every other guest email.
 * Supabase fills the Go template fields ({{ .ConfirmationURL }}, {{ .Email }}) when it sends, so these are rendered
 * once, to supabase/templates, by scripts/build-auth-emails.mts, and uploaded with their subjects by
 * scripts/setup-supabase.mjs. The repo is their source, never the Supabase dashboard:
 * tests/unit/auth-emails.spec.tsx fails while the files are older than this component.
 *
 * Supabase delivers them only once the project has its own mail server (GO-LIVE.md): without one it refuses every
 * address outside the Supabase team, and it refuses custom emails too.
 *
 * What each email promises is what the site does: sign-in is Supabase's PKCE flow (lib/supabase/client.ts,
 * app/auth/callback exchanges the code), so a link signs the guest in only in the browser that asked for it; every
 * link works once; and it lasts LINK_LIFETIME_HOURS, which scripts/setup-supabase.mjs sets on the project
 * (`mailer_otp_exp`) when it uploads the emails.
 */

export const CONFIRMATION_URL = '{{ .ConfirmationURL }}'
export const EMAIL = '{{ .Email }}'
/** The live site and inbox, whatever the machine that renders them has in its environment. */
export const AUTH_EMAIL_SITE = SITE_ORIGIN
export const AUTH_EMAIL_SUPPORT = CONTACT_EMAIL
const HOST = new URL(AUTH_EMAIL_SITE).hostname
/** How long a link works, as the emails say it. Supabase's `mailer_otp_exp` must be this many hours in seconds. */
export const LINK_LIFETIME_HOURS = 1
const LIFETIME = `within ${LINK_LIFETIME_HOURS} hour${LINK_LIFETIME_HOURS === 1 ? '' : 's'}`

export type AuthEmailKind = 'confirmation' | 'magic_link' | 'recovery'

interface AuthEmailCopy {
  subject: string
  preheader: string
  eyebrow: string
  heading: string
  lead: string
  cta: string
  /** Directly under the button: where to open the link, and for how long it works. */
  helper: string
  ignore: string
}

export const AUTH_EMAILS: Record<AuthEmailKind, AuthEmailCopy> = {
  confirmation: {
    subject: `Confirm your email for ${BRAND}`,
    preheader: `Confirm your email to finish setting up your ${BRAND} account.`,
    eyebrow: 'One more step',
    heading: 'Confirm your email',
    lead: `Tap the button to confirm ${EMAIL}. Then your bookings and saved tours are in one place, on any device.`,
    cta: 'Confirm my email',
    helper: `Open it in the browser you signed up in, and you land on ${HOST} signed in. It works once, ${LIFETIME}.`,
    ignore: `Didn’t create an account with ${BRAND}? You can ignore this email.`,
  },
  magic_link: {
    subject: `Your sign-in link for ${BRAND}`,
    preheader: `Tap the button inside to sign in to ${BRAND}.`,
    eyebrow: 'Sign in',
    heading: 'Your sign-in link',
    lead: `Tap the button to sign in as ${EMAIL}.`,
    cta: 'Sign me in',
    helper: `Open it in the browser where you asked for it, and you land on ${HOST} signed in. It works once, ${LIFETIME}.`,
    ignore: 'Didn’t ask to sign in? You can ignore this email.',
  },
  recovery: {
    subject: `Reset your ${BRAND} password`,
    preheader: `Choose a new password for your ${BRAND} account.`,
    eyebrow: 'Your password',
    heading: 'Choose a new password',
    lead: `Tap the button to choose a new password for ${EMAIL}.`,
    cta: 'Choose a new password',
    helper: `Open it in the browser where you asked for it, and you land on ${HOST} to choose it. It works once, ${LIFETIME}.`,
    ignore: 'Didn’t ask for this? You can ignore this email, and your password stays the same.',
  },
}

/** Every link goes to Supabase's verify address first, which can look odd in a sign-in email: say so plainly. */
export const FALLBACK_LINE = `Button not working? Paste this link into the same browser; it goes through Supabase, our sign-in service, to ${HOST}.`

/** The button at 49px (15px padding around the 19.2px line the Button component sets) with 16px text (a full-width tap target on phones through .mapl-cta-block). */
const cta = { ...s.cta, fontSize: 16, lineHeight: '20px', padding: '15px 32px' }
/** The lead at 16px everywhere (the shared hero lead is 15px on desktop). */
const lead = { ...s.heroLead, fontSize: 16 }
const note = { ...s.note, fontSize: 14, lineHeight: 1.5 }
/** The helper carries the instruction that prevents the main failure and says where the tap lands, so it is body
 *  size on phones (.mapl-body) and in the lead's colour: the only muted text below the button is the small print. */
const helper = { ...note, fontSize: 16, color: '#57534C', marginTop: 8 }
/** The fallback link in the muted ink (5.38:1 on white), so the filled button is the one heavy element below the heading. */
const link = { color: '#6E6A62', textDecoration: 'underline' }

/** Hover and keyboard focus for the button and the fallback link, where a mail client keeps head styles; a short
 *  hover fade only for readers who have not asked for less motion; the last line's desktop breathing room, taken
 *  back on phones, whose layout already pads the card's foot; and the letterhead's tagline and footer at 14px (their
 *  classes do nothing in other emails). */
export const AUTH_HEAD_STYLES = [
  '.mapl-auth-cta:hover { background-color: #F5B400 !important; color: #10262B !important; }',
  '.mapl-auth-cta:focus-visible { outline: 3px solid #1A1714; outline-offset: 3px; }',
  '.mapl-auth-link:hover { color: #1A1714 !important; }',
  '.mapl-auth-link:focus-visible { outline: 2px solid #1A1714; outline-offset: 2px; }',
  '@media (prefers-reduced-motion: no-preference) { .mapl-auth-cta { transition: background-color 150ms ease; } }',
  '@media (max-width: 480px) { .mapl-auth-last { margin-bottom: 0 !important; } }',
  '.mapl-brand p, .mapl-foot p { font-size: 14px !important; }',
].join('\n')

export default function AuthEmail({ kind }: { kind: AuthEmailKind }) {
  const c = AUTH_EMAILS[kind]
  return (
    <MaplLayout preheader={c.preheader} title={c.heading} headStyles={AUTH_HEAD_STYLES}>
      <Text style={{ ...s.eyebrow, fontSize: 14 }}>{c.eyebrow}</Text>
      <Heading as="h1" style={s.hero} className="mapl-h1">{c.heading}</Heading>
      <Text className="mapl-body" style={lead}>{c.lead}</Text>
      <Section style={s.ctaWrap}>
        <Button href={CONFIRMATION_URL} className="mapl-cta-block mapl-auth-cta" style={cta}>{c.cta}</Button>
      </Section>
      <Text className="mapl-body" style={helper}>{c.helper}</Text>
      {/* One paragraph, so the link's purpose is in its own context (WCAG 2.4.4): the sentence, then the URL. */}
      <Text className="mapl-note" style={{ ...note, marginTop: 24 }}>
        {FALLBACK_LINE}
        <br />
        <Link href={CONFIRMATION_URL} className="mapl-auth-link" style={{ ...link, wordBreak: 'break-all', display: 'inline-block', marginTop: 6 }}>{CONFIRMATION_URL}</Link>
      </Text>
      <Text className="mapl-note mapl-auth-last" style={{ ...note, marginTop: 24, marginBottom: 22 }}>{c.ignore}</Text>
    </MaplLayout>
  )
}

/** Each email's subject and HTML, rendered for the live site whatever this machine's environment says. */
export async function renderAuthEmails(): Promise<Record<AuthEmailKind, { subject: string; html: string }>> {
  const saved = { site: process.env.NEXT_PUBLIC_SITE_URL, support: process.env.EMAIL_SUPPORT }
  process.env.NEXT_PUBLIC_SITE_URL = AUTH_EMAIL_SITE
  process.env.EMAIL_SUPPORT = AUTH_EMAIL_SUPPORT
  try {
    const out = {} as Record<AuthEmailKind, { subject: string; html: string }>
    for (const kind of Object.keys(AUTH_EMAILS) as AuthEmailKind[]) {
      // Rendered outside Next (tsx, Vitest), React Email's hidden preview line carries two NUL characters; Supabase
      // keeps templates in Postgres, which refuses NUL with a bare "failed to update Auth config". NUL has no place in
      // an email, so it goes. The emails the site sends through Next have none.
      const html = (await render(createElement(AuthEmail, { kind }))).replace(/\u0000/g, '')
      out[kind] = { subject: AUTH_EMAILS[kind].subject, html }
    }
    return out
  } finally {
    if (saved.site === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
    else process.env.NEXT_PUBLIC_SITE_URL = saved.site
    if (saved.support === undefined) delete process.env.EMAIL_SUPPORT
    else process.env.EMAIL_SUPPORT = saved.support
  }
}
