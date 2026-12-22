import { NextRequest, NextResponse } from 'next/server'
import { sendEmail } from '@/lib/email/send'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { contactSpam, mailboxKey, noRealWords, replyHotel } from '@/lib/contact-spam'
import { isTorExit } from '@/lib/tor-exit'
import { guestNames } from '@/lib/guest-name'
import { BRAND_FROM, SUPPORT_EMAIL } from '@/lib/contact'
import { BRAND } from '@/lib/region'
import ContactMessage from '@/emails/ContactMessage'
import ContactAutoReply from '@/emails/ContactAutoReply'
import PriceRequestAutoReply, { PRICE_REQUEST_REPLY_SUBJECT } from '@/emails/PriceRequestAutoReply'
import TourPriceRequestReply, { TOUR_PRICE_REPLY_SUBJECT } from '@/emails/TourPriceRequestReply'
import { experiences } from '@/lib/experiences'

/**
 * Contact form handler.
 *
 * Two emails per submission:
 *   1. Ops alert → the contact inbox  (replyTo = visitor's email,
 *      so hitting "Reply" in their inbox goes straight to the visitor)
 *   2. Branded auto-reply → the visitor, confirming receipt. It carries
 *      nothing they typed beyond a checked first name (or a checked hotel on
 *      a price request): the address is unverified, so an echo would deliver
 *      a stranger whatever a spammer wrote, from our domain.
 *
 * The visitor-side auto-reply is best-effort: if it fails we still
 * accept the submission (the ops alert is the load-bearing one). If the
 * ops alert fails, we return 500 so the form surfaces the error and the
 * visitor can retry rather than think their message vanished.
 *
 * Spam (lib/contact-spam, stricter from a Tor exit) sends neither email; other
 * text with no real words, and anything else from a Tor exit, reaches the team
 * flagged and is never answered; and one inbox gets at most two auto-replies
 * an hour, so the form cannot be used to mail a stranger.
 */

export const runtime = 'nodejs'

const EMAIL_RE = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i

interface ContactBody {
  name?: string
  email?: string
  subject?: string
  message?: string
  /** Honeypot, real users never fill this. Bots fill every visible input. */
  website?: string
  /** Set by the transfers page's "Ask for a price" form. */
  kind?: string
  hotel?: string
  tripType?: string
  passengers?: number
  /** Set by a tour page's "Staying elsewhere?" sheet (kind `tour_price`): the tour, where the guest stays, how many. */
  tourId?: number
  place?: string
  guests?: number
  /** The language the guest reads the site in, for whoever answers. */
  lang?: string
}

const PRICE_SUBJECT_PREFIX = 'Unlisted hotel · '

/** "Spanish" for "es", for whoever answers; English for anything that is not a language. */
function languageName(code: unknown): string {
  if (typeof code !== 'string' || !/^[a-z]{2}(-[a-z0-9]{2,3})?$/i.test(code)) return 'English'
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? 'English'
  } catch {
    return 'English'
  }
}

/**
 * A tour price request (components/ElsewhereSheet), or null when it names no tour of ours or no place. The tour is ours
 * by its id, so its title is never the visitor's words; the place is the one thing they typed.
 */
function readTourAsk(body: ContactBody, line: (v: unknown, max: number) => string): { title: string; place: string; guests: number; language: string } | null {
  const tour = experiences.find((e) => e.id === Number(body.tourId))
  const place = line(body.place, 120)
  if (!tour || place.length < 2) return null
  return {
    title: tour.title,
    place,
    guests: Math.min(50, Math.max(1, Math.round(Number(body.guests)) || 1)),
    language: languageName(body.lang),
  }
}

export async function POST(req: NextRequest) {
  const ip = getIp(req)
  if (rateLimit(ip, { windowMs: 60_000, max: 3, bucket: 'contact' })) {
    return NextResponse.json(
      { error: 'Too many submissions, please wait a minute and try again.' },
      { status: 429 },
    )
  }

  // Every form sends JSON. Requiring it makes a browser on another site
  // ask first (a CORS preflight, which this route never grants), so no other
  // page can post this form from its own visitors' browsers and addresses.
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 415 })
  }

  // 2. Parse + validate.
  let body: ContactBody
  try {
    body = (await req.json()) as ContactBody
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  // A field that is not a string is an empty one, never a crash.
  const text = (v: unknown) => (typeof v === 'string' ? v : '')

  // Honeypot. A filled hidden field never drops the message: browsers fill
  // hidden fields (autofill, password managers, AI form fillers), so "filled"
  // does not mean "bot". The message is delivered with a flag in the subject
  // and the field's value inside, and only the auto-reply is skipped, so a
  // bot never gets mail sent to an address it typed. The per-IP rate limit
  // above still caps any flood.
  const hidden = text(body.website).trim().slice(0, 120)
  const trapped = hidden.length > 0
  if (trapped) console.warn('[contact] hidden field filled, delivering flagged')

  // The name and subject end up in a subject line: one line, no control characters.
  const line = (v: unknown, max: number) =>
    text(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  const email = text(body.email).trim().slice(0, 200)
  const tourAsk = body.kind === 'tour_price' ? readTourAsk(body, line) : null
  if (body.kind === 'tour_price' && !tourAsk) return NextResponse.json({ error: 'Please tell us where you are staying.' }, { status: 400 })
  // The sheet asks for no name: the team sees the address, as they do on a ride's price request.
  const name = tourAsk ? line(email.split('@')[0], 120) || 'A guest' : line(body.name, 120)
  const subject = tourAsk ? `Tour price · ${tourAsk.title} · from ${tourAsk.place}` : line(body.subject, 200)
  const message = tourAsk
    ? 'A guest staying outside our pickup area asked for a price.\n\n' +
      `Tour: ${tourAsk.title}\n` +
      `Pickup from: ${tourAsk.place}\n` +
      `Guests: ${tourAsk.guests}\n` +
      `Reads the site in: ${tourAsk.language}\n\n` +
      'Reply with a price and how they would reach the tour, or say that we cannot pick up there.'
    : text(body.message).trim().slice(0, 5000)
  // What the visitor typed, which is all the spam rules judge. Our own words around a tour request would read as theirs.
  const typed = tourAsk ? { subject: '', message: tourAsk.place } : { subject, message }

  if (!name) return NextResponse.json({ error: 'Please enter your name.' }, { status: 400 })
  if (!email || !EMAIL_RE.test(email))
    return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 })
  if (!message)
    return NextResponse.json({ error: 'Please include a message.' }, { status: 400 })

  // Every one of the bot's posts on record came through a Tor exit and no real
  // message on record has. Tor alone never holds a post: with one of the bot's
  // marks it is held (lib/contact-spam), without one it reaches the team
  // flagged and is never answered, so nothing typed through Tor makes us mail
  // a stranger. The list is cached for an hour and any failure reads as not
  // Tor, which keeps the rules as they were before it.
  const tor = await isTorExit(ip)

  // Spam sends nothing, not even to us, and is told it worked so the bot has
  // nothing to adjust to. The log names the rule, never the address.
  const spam = contactSpam({ email, ...typed, tor })
  if (spam) {
    console.warn(`[contact] held as spam: ${spam}`)
    return NextResponse.json({ ok: true })
  }
  if (tor) console.warn('[contact] Tor exit, delivering flagged with no auto-reply')

  // A bot that types only a number, from a different ordinary address each
  // time, cannot be told from a guest by the spam rules. Text with no real
  // words still reaches the team, flagged, but is never
  // answered, so it cannot make us mail a stranger.
  const wordless = noRealWords(typed.subject, typed.message)

  // The transfers page's "Ask for a price" form gets its own auto-reply: the
  // general one would echo the team's internal note to the guest and guess a
  // first name from the email address. The subject also identifies the form,
  // for a page that sends only the subject and message.
  const legacy = subject.startsWith(PRICE_SUBJECT_PREFIX)
  const priceRequest =
    body.kind === 'price_request' || legacy
      ? {
          hotel: (typeof body.hotel === 'string' && body.hotel.trim()
            ? body.hotel
            : legacy ? subject.slice(PRICE_SUBJECT_PREFIX.length) : ''
          ).trim().slice(0, 200),
          tripType: (body.tripType === 'one_way' || (!body.tripType && /Trip type: One-way/.test(message))
            ? 'one_way'
            : 'round_trip') as 'one_way' | 'round_trip',
          passengers: Math.min(50, Math.max(1, Math.round(
            Number(body.passengers) || Number(message.match(/Passengers: (\d+)/)?.[1]) || 1,
          ))),
        }
      : null

  if (wordless) console.warn('[contact] no real words, delivering flagged with no auto-reply')

  // Decided before the team's copy goes out, so that copy says truthfully
  // whether the visitor heard from us. Gmail's dotted variants are one inbox,
  // so they count together.
  const replyCapped =
    !trapped && !wordless && !tor && rateLimit(mailboxKey(email), { windowMs: 3_600_000, max: 2, bucket: 'contact-reply' })
  if (replyCapped) console.warn('[contact] auto-reply skipped: this inbox already had two this hour')
  const autoReply = !trapped && !wordless && !tor && !replyCapped

  const checks: string[] = []
  if (trapped) {
    checks.push(
      `Check this one: the form's hidden anti-spam field came back filled with "${hidden}". ` +
        `That is either a bot or the visitor's browser filling a hidden field, so read it before replying.`,
    )
  }
  if (wordless) {
    checks.push(
      'Check this one: it has no real words in it, which is how the contact-form spam bot writes. ' +
        'The visitor was not sent the automatic reply, so write back only if it looks real.',
    )
  }
  if (tor) {
    checks.push(
      'Check this one: it was sent through Tor, a network that hides where the sender is, which is how the ' +
        'contact-form spam bot posts. The visitor was not sent the automatic reply, so write back only if it looks real.',
    )
  }

  const submittedAt = new Date().toISOString()
  // Said back to an unverified address, so only when it is a name.
  const { firstName } = guestNames({ full_name: name })

  // Both messages are sent FROM the contact inbox, under the brand's full
  // name (lib/contact BRAND_FROM), so visitors see one sender and any bounce
  // or out-of-office reply lands back where it can be handled.

  // 3. Ops alert, load-bearing. Failure = 500 so the user can retry.
  const opsRes = await sendEmail({
    to: SUPPORT_EMAIL,
    from: BRAND_FROM,
    subject:
      (trapped ? '[Check: hidden field filled] ' : wordless ? '[Check: no words] ' : tor ? '[Check: sent through Tor] ' : '') +
      (subject
        ? `${BRAND} · Contact · ${subject}`
        : `${BRAND} · Contact · message from ${name}`),
    replyTo: email,
    react: ContactMessage({
      name,
      email,
      subject,
      message: [...checks, message].join('\n\n'),
      submittedAt,
      origin: ip !== 'unknown' ? ip : null,
      autoReply,
    }),
    tags: [{ name: 'category', value: 'contact_form' }],
  })

  if (!opsRes.ok) {
    console.error('[contact] ops email failed', opsRes.error)
    return NextResponse.json(
      { error: `We couldn’t deliver your message right now. Please try again or email ${SUPPORT_EMAIL} directly.` },
      { status: 500 },
    )
  }

  // 4. Auto-reply, best effort. Log on failure but still return success
  //    because the message DID reach the team. Never to a flagged message,
  //    nor past the inbox's two an hour.
  if (!autoReply) return NextResponse.json({ ok: true })
  const replyRes = tourAsk
    ? await sendEmail({
        to: email,
        from: BRAND_FROM,
        subject: TOUR_PRICE_REPLY_SUBJECT,
        react: TourPriceRequestReply({ tour: tourAsk.title, place: replyHotel(tourAsk.place), guests: tourAsk.guests }),
        tags: [{ name: 'category', value: 'tour_price_auto_reply' }],
      })
    : priceRequest?.hotel
    ? await sendEmail({
        to: email,
        from: BRAND_FROM,
        subject: PRICE_REQUEST_REPLY_SUBJECT,
        react: PriceRequestAutoReply({ ...priceRequest, hotel: replyHotel(priceRequest.hotel) }),
        tags: [{ name: 'category', value: 'price_request_auto_reply' }],
      })
    : await sendEmail({
        to: email,
        from: BRAND_FROM,
        subject: `Thanks for writing to ${BRAND}`,
        react: ContactAutoReply({ firstName }),
        tags: [{ name: 'category', value: 'contact_auto_reply' }],
      })

  if (!replyRes.ok) {
    console.warn('[contact] auto-reply failed (ops alert sent)', replyRes.error)
  }

  return NextResponse.json({ ok: true })
}
