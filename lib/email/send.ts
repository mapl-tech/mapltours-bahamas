import { createHash } from 'crypto'
import { Resend } from 'resend'
import { render } from '@react-email/render'
import { BRAND, CONTACT_EMAIL } from '@/lib/region'

/**
 * Thin Resend wrapper used by every transactional email in the app.
 *
 *  • Always renders a plain-text alternative (Gmail penalises HTML-only mail).
 *  • Pins the "from" and "reply-to" to brand addresses.
 *  • Silent-logs failures so a single bad template doesn't crash the request
 *    that triggered the email (e.g. a Stripe webhook must still ack).
 */

// The brand in full, as every sender names it. Both read from lib/region, the one place the site's own inbox is written.
const FROM_FALLBACK = `${BRAND} <${CONTACT_EMAIL}>`
const REPLY_TO_FALLBACK = CONTACT_EMAIL

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null

/**
 * Normalize an `EMAIL_FROM` / `EMAIL_SUPPORT` env value into one of the two
 * formats Resend accepts:
 *   • `email@example.com`
 *   • `Display Name <email@example.com>`
 *
 * Repairs a handful of common env-config mistakes that otherwise produce a
 * `validation_error: Invalid \`from\` field` from Resend with no further
 * useful detail:
 *   • Wrapping quotes (`"MAPL <…>"`)
 *   • Smart unicode angle brackets (`MAPL ‹…›`)
 *   • Missing angle brackets (`MAPL Tours contact@example.com`)
 *   • Stray internal whitespace (`MAPL Tours <  trips@…  >`)
 *
 * Anything we can't repair cleanly falls back to a known-good default so
 * a misconfigured env never blocks a paid transaction.
 */
function normalizeAddress(raw: string | undefined, fallback: string, label: string): string {
  if (!raw || !raw.trim()) return fallback
  let s = raw.trim()

  // Strip wrapping quotes.
  while ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim()
  }

  // Replace smart / fullwidth angle brackets with ASCII < >.
  s = s.replace(/[‹⟨〈＜]/g, '<').replace(/[›⟩〉＞]/g, '>')

  const emailRe = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
  const bareValid = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i
  const namedValid = /^[^<>]+<\s*[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\s*>$/i

  if (bareValid.test(s)) return s
  if (namedValid.test(s)) {
    // Normalize the spacing inside the angle brackets.
    return s.replace(
      /<\s*([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\s*>/i,
      '<$1>',
    )
  }

  // Recovery, pull out the email and rewrap it cleanly.
  const match = s.match(emailRe)
  if (match) {
    const email = match[0]
    const namePart = s.replace(email, '').replace(/[<>"']/g, '').trim()
    const repaired = namePart ? `${namePart} <${email}>` : email
    console.warn(`[email] normalized malformed ${label} env value`, {
      raw,
      repaired,
    })
    return repaired
  }

  console.warn(`[email] ${label} env value couldn't be parsed; using fallback`, {
    raw,
    fallback,
  })
  return fallback
}

export interface SendEmailInput {
  to: string | string[]
  subject: string
  react: React.ReactElement
  /** Override the default sender (EMAIL_FROM) for category-specific outboxes,
   *  e.g. the contact form sending from the contact inbox. */
  from?: string
  /** Override the default reply-to (support@…) for category-specific inboxes */
  replyTo?: string
  /** Optional Resend tags for filtering in their dashboard */
  tags?: { name: string; value: string }[]
  /** Blind copies. Used so operations and the driver receive exactly what the
   *  guest received, without either address appearing in the guest's headers. */
  bcc?: string | string[]
  /** Extra message headers, e.g. List-Unsubscribe on marketing mail. */
  headers?: Record<string, string>
  /** Resend idempotency key, so a retried send can never deliver twice. */
  idempotencyKey?: string
  /**
   * Names WHAT this email is ("booking-confirmed/<booking id>"), for a send
   * the caller may repeat after an unclear failure: the Stripe webhook is
   * redelivered when a confirmation did not come back as sent, and "did not
   * come back" includes "Resend took it and the answer was lost".
   *
   * It becomes a Resend idempotency key together with a fingerprint of the
   * message itself, so a repeat of the SAME message inside Resend's 24-hour
   * window is delivered once, while a message that changed in between is a
   * new send. (A bare key reused with different content is refused by Resend,
   * which would hold a changed confirmation back for a day.)
   * Ignored when `idempotencyKey` is given.
   *
   * Once Resend has the email, its number for it is written down under this
   * name (`sent_emails`, migration 049): the proof that an email marked as sent
   * really went (lib/email/claim whatBecameOf).
   */
  dedupe?: string
  /**
   * Stop waiting for Resend after this long and report a failure. Without
   * it a stalled send holds the caller until the platform kills the function,
   * AFTER the caller has claimed the email as sent, so nothing ever retries
   * and the guest never gets it. Use it with `dedupe`, so the retry that
   * follows cannot deliver a second copy of a send that was only slow.
   */
  timeoutMs?: number
}

export interface SendEmailResult {
  ok: boolean
  id?: string
  error?: string
}

const TIMED_OUT = Symbol('timed out')

/**
 * Write down that a named email went. Never fails the send, which has happened: with no record the job that finishes
 * things asks Resend for the same email once more, is answered with this one, and writes it then.
 */
export async function recordSent(name: string, id: string | undefined): Promise<void> {
  try {
    const { createServiceClient } = await import('@/lib/supabase/service')
    const { error } = await createServiceClient().from('sent_emails').upsert({ name, email_id: id ?? null }, { onConflict: 'name', ignoreDuplicates: true })
    if (error) console.warn('[email] sent, but not written down', { name, error: error.message })
  } catch (err) {
    console.warn('[email] sent, but not written down', { name, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * An email as its HTML and its plain text. React writes a template in fixed blocks and leaves zero bytes at the end of
 * one when the next character, a middle dot or a curly quote, does not fit in it. They are nobody's words, no email may
 * carry one, and a spam filter counts them against the message, so they come out; nothing else goes with them.
 */
async function rendered(react: React.ReactElement): Promise<{ html: string; text: string }> {
  const clean = (s: string) => s.replace(/\u0000/g, '')
  return { html: clean(await render(react)), text: clean(await render(react, { plainText: true })) }
}

/** A short, stable fingerprint of exactly what is being sent. */
function messageFingerprint(to: string | string[], subject: string, html: string): string {
  return createHash('sha256').update(JSON.stringify([to, subject, html])).digest('hex').slice(0, 32)
}

export async function sendEmail({
  to, subject, react, from, replyTo, tags, bcc, headers, idempotencyKey, dedupe, timeoutMs,
}: SendEmailInput): Promise<SendEmailResult> {
  if (!resend) {
    // Dev convenience, no Resend key means we only log.
    console.warn('[email] RESEND_API_KEY not set, would have sent:', subject, 'to', to)
    return { ok: false, error: 'RESEND_API_KEY missing' }
  }

  const defaultFrom = normalizeAddress(process.env.EMAIL_FROM, FROM_FALLBACK, 'EMAIL_FROM')
  const finalFrom = from
    ? normalizeAddress(from, defaultFrom, 'from')
    : defaultFrom
  const fallbackReplyTo = normalizeAddress(
    process.env.EMAIL_SUPPORT,
    REPLY_TO_FALLBACK,
    'EMAIL_SUPPORT',
  )
  const finalReplyTo = replyTo
    ? normalizeAddress(replyTo, fallbackReplyTo, 'replyTo')
    : fallbackReplyTo

  try {
    const { html, text } = await rendered(react)

    const key = idempotencyKey ?? (dedupe ? `${dedupe}/${messageFingerprint(to, subject, html)}` : undefined)
    const sending = resend.emails.send({
      from: finalFrom,
      to,
      subject,
      html,
      text,
      replyTo: finalReplyTo,
      // Empty arrays are rejected by Resend, so only include when present.
      ...(bcc && (Array.isArray(bcc) ? bcc.length : bcc) ? { bcc } : {}),
      ...(headers && Object.keys(headers).length ? { headers } : {}),
      tags,
    }, ...(key ? [{ idempotencyKey: key }] : []))

    let timer: ReturnType<typeof setTimeout> | undefined
    const outcome = timeoutMs && timeoutMs > 0
      ? await Promise.race([
          sending,
          new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs) }),
        ]).finally(() => clearTimeout(timer))
      : await sending
    if (outcome === TIMED_OUT) {
      // The request may still land. Whoever retries carries the same key, so
      // it cannot become a second delivery. A late rejection is swallowed.
      sending.catch(() => {})
      console.error('[email] send timed out', { subject, to, timeoutMs })
      return { ok: false, error: 'timeout' }
    }
    const { data, error } = outcome

    if (error) {
      console.error('[email] send failed', { subject, to, error })
      return { ok: false, error: error.message }
    }
    if (dedupe) await recordSent(dedupe, data?.id)
    return { ok: true, id: data?.id }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error'
    console.error('[email] render/send threw', { subject, to, err: msg })
    return { ok: false, error: msg }
  }
}

/** One email of a batch: its own recipient, words and headers. */
export interface BatchEmailInput {
  to: string
  subject: string
  react: React.ReactElement
  tags?: { name: string; value: string }[]
  headers?: Record<string, string>
}

export interface SendEmailBatchResult {
  /** True when the request was answered; each email's own outcome is in `results`. */
  ok: boolean
  /** One per input email, in the same order. */
  results: SendEmailResult[]
  error?: string
}

/**
 * Several separate emails in ONE Resend request (the batch endpoint, up to
 * 100 a call): each its own recipient and content, so nobody sees anyone
 * else's address, while the request counts once against Resend's 10 a
 * second. Same From, Reply-To, plain-text alternative, timeout and logging as
 * sendEmail. Validation is permissive: one refused address does not hold back
 * the others. The one idempotency key covers the whole request, so a repeat
 * of the same batch inside Resend's 24 hours is delivered once.
 */
export async function sendEmailBatch(
  emails: BatchEmailInput[],
  { idempotencyKey, timeoutMs }: { idempotencyKey: string; timeoutMs?: number },
): Promise<SendEmailBatchResult> {
  const failAll = (error: string): SendEmailBatchResult => ({ ok: false, error, results: emails.map(() => ({ ok: false, error })) })
  if (emails.length === 0) return { ok: true, results: [] }
  if (emails.length > 100) return failAll('a batch holds at most 100 emails')
  if (!resend) {
    console.warn('[email] RESEND_API_KEY not set, would have sent a batch of', emails.length)
    return failAll('RESEND_API_KEY missing')
  }

  const from = normalizeAddress(process.env.EMAIL_FROM, FROM_FALLBACK, 'EMAIL_FROM')
  const replyTo = normalizeAddress(process.env.EMAIL_SUPPORT, REPLY_TO_FALLBACK, 'EMAIL_SUPPORT')

  try {
    const payload = await Promise.all(emails.map(async (e) => ({
      from,
      to: e.to,
      subject: e.subject,
      ...(await rendered(e.react)),
      replyTo,
      ...(e.headers && Object.keys(e.headers).length ? { headers: e.headers } : {}),
      ...(e.tags?.length ? { tags: e.tags } : {}),
    })))
    const sending = resend.batch.send(payload, { idempotencyKey, batchValidation: 'permissive' })

    let timer: ReturnType<typeof setTimeout> | undefined
    const outcome = timeoutMs && timeoutMs > 0
      ? await Promise.race([
          sending,
          new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs) }),
        ]).finally(() => clearTimeout(timer))
      : await sending
    if (outcome === TIMED_OUT) {
      // It may still land; a repeat carries the same key, so it cannot deliver twice.
      sending.catch(() => {})
      console.error('[email] batch timed out', { count: emails.length, timeoutMs })
      return failAll('timeout')
    }
    const { data, error } = outcome
    if (error || !data) {
      console.error('[email] batch failed', { count: emails.length, error })
      return failAll(error?.message ?? 'no answer')
    }
    // Permissive: refused emails are listed by index; the rest went, ids in order.
    const refused = new Map((data.errors ?? []).map((x) => [x.index, x.message]))
    const ids = (data.data ?? []).map((x) => x.id)
    let next = 0
    const results = emails.map((_, i): SendEmailResult => (refused.has(i) ? { ok: false, error: refused.get(i) } : { ok: true, id: ids[next++] }))
    if (refused.size) console.error('[email] batch refused some emails', { count: emails.length, refused: refused.size })
    return { ok: true, results }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error'
    console.error('[email] batch render/send threw', { count: emails.length, err: msg })
    return failAll(msg)
  }
}

const list = (v: string | undefined): string[] =>
  (v ?? '').split(',').map((e) => e.trim()).filter((e) => e.includes('@'))

/**
 * The ride partner's own inbox, for mail addressed TO them (booking alerts, payment notices), or null: DRIVER_NOTIFY_EMAIL
 * and nothing else.
 *
 * Never DRIVER_ALLOWED_EMAILS, who may open the driver portal: that is set on a developer's machine and on every
 * preview so the portal can be tried there, while this inbox is set in production alone, so nothing tried anywhere
 * else reaches the partner as a real booking. Unset, a ride's alert goes to operations, as a tour's does
 * (tourOperatorEmail).
 */
export function driverNotifyEmail(): string | null {
  return list(process.env.DRIVER_NOTIFY_EMAIL)[0] ?? null
}

/**
 * The tour partner's inbox (TOUR_OPERATOR_EMAIL), for mail about a paid tour: its booking alert, its
 * cancellation, a payment notice. One partner drives the rides and runs the tours today, so both inboxes are
 * theirs; they stay two settings so that a tour guest's name, hotel and phone never reach a ride partner who is
 * somebody else. Unset: tour mail goes to operations alone, who pass the booking on.
 */
export function tourOperatorEmail(): string | null {
  const e = list(process.env.TOUR_OPERATOR_EMAIL)[0]
  return e && VALID_EMAIL.test(e.trim()) ? e.trim() : null
}

/** Whose booking an alert is about: a ride, a tour, or our own systems (operations alone). */
export type AlertKind = 'transfer' | 'tour' | 'ops'

/**
 * A real address, not merely a string with an @ in it.
 *
 * Stricter than the pattern normalizeAddress uses, deliberately: the domain is
 * dot-separated labels rather than "anything containing dots", so `a@b..com`
 * and `a@b` are both rejected. This guards a send whose OTHER recipient is the
 * operations inbox, and Resend fails the whole send on one bad address.
 */
const VALID_EMAIL = /^[A-Z0-9._%+-]+@(?:[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?\.)+[A-Z]{2,}$/i

/**
 * Who gets a "new booking" or "new transfer" alert: operations, and the driver
 * who has to run it.
 *
 * The driver is the point of this: a message addressed to them, not a blind
 * copy of somebody else's receipt, arriving the moment a booking lands, with
 * the pickup, the drop-off and the pickup time the guest asked for laid out
 * for the person driving rather than the person travelling.
 *
 * On disclosure: the alert shows the total paid and the per-line prices, and
 * nothing else financial. Both guest templates suppress the subtotal and the
 * booking fee outright (TransferConfirmed sets showBreakdown to false), so no
 * number here reveals a margin the driver could not already derive from the
 * total and their own agreed rate.
 *
 * Driver resolution is deliberately the same rule used everywhere else, via
 * driverNotifyEmail(): with no inbox named nobody is added, because mailing
 * the wrong person a guest's details is worse than mailing none.
 *
 * The address is validated properly rather than checked for an '@'. Resend
 * rejects a whole send if ANY recipient is malformed, so a fat-fingered
 * DRIVER_NOTIFY_EMAIL would otherwise take the operations alert down with it,
 * turning a driver's typo into a booking nobody is told about.
 */
export function operatorAlertRecipients(ops: string[], kind: AlertKind = 'transfer'): string[] {
  // The partner who runs this kind of booking: rides to the transport partner's inbox, tours to the tour
  // partner's, and an alert about our own systems (a digest across bookings) to operations alone.
  const partner = kind === 'transfer' ? driverNotifyEmail() : kind === 'tour' ? tourOperatorEmail() : null
  return Array.from(
    new Set(
      [...ops, partner]
        .filter((e): e is string => !!e && VALID_EMAIL.test(e.trim()))
        .map((e) => e.trim().toLowerCase()),
    ),
  )
}

/**
 * BCC for the guest's own CONFIRMATION: operations, and nobody else.
 *
 * The driver is deliberately absent (the owner's rule): copied here, every
 * booking would reach them twice, once as a blind copy of a letter addressed
 * to someone else. They get the operator alert instead, which is addressed to
 * them, arrives at the same moment, and is written for the person running the
 * trip rather than for the person taking it.
 *
 * Note this is only the CONFIRMATION. The day-of mail and the manual dispatch
 * send still use opsBcc() and still copy the driver, because those are the
 * messages about the run itself: the day-of email is largely their own name,
 * vehicle and number, and they should see exactly what the guest was told.
 */
export function confirmationBcc(guestEmail?: string | null): string[] {
  const ops = list(process.env.OPERATIONS_EMAIL ?? CONTACT_EMAIL)
  const guest = (guestEmail ?? '').toLowerCase()
  return Array.from(new Set(ops.map((e) => e.toLowerCase()))).filter((e) => e !== guest)
}

/**
 * Who gets a blind copy of guest-facing operational mail: MAPL operations and
 * the driver's inbox (DRIVER_NOTIFY_EMAIL), so both hold exactly what the
 * guest holds. None named, none copied (see driverNotifyEmail).
 */
export function opsBcc(guestEmail?: string | null, extra?: (string | null | undefined)[]): string[] {
  const ops = list(process.env.OPERATIONS_EMAIL ?? CONTACT_EMAIL)
  const drivers = list(process.env.DRIVER_NOTIFY_EMAIL)

  const all = [...ops, ...drivers, ...(extra ?? [])]
    .filter((e): e is string => !!e && e.includes('@'))
    .map((e) => e.toLowerCase())
  const guest = (guestEmail ?? '').toLowerCase()
  return Array.from(new Set(all)).filter((e) => e !== guest)
}
