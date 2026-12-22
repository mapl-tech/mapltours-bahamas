import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createElement } from 'react'
import { claimEmailChannel, releaseEmailChannel, whatBecameOf } from '@/lib/email/claim'
import { moneyDb } from '../stubs/money-db'

/**
 * The proof that an email went (Dec 21 2026).
 *
 * A booking email is marked as sent just before it goes, so that two requests at once send it once. A request that
 * stopped in between left the mark and no email, and the desk said "Sent" about a ride the partner had never heard of.
 * Now the mail service's number for an email is written under its name once it has it, and a mark some minutes old with
 * no such record is one that never went.
 */
const mail = vi.hoisted(() => ({ answer: { data: { id: 'em_7' }, error: null } as { data: unknown; error: null | { message: string } }, sent: 0 }))
vi.mock('resend', () => ({ Resend: class { emails = { send: async () => { mail.sent += 1; return mail.answer } } } }))
const ctx = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => { if (!ctx.client) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL'); return ctx.client } }))

const NOW = Date.parse('2027-01-12T18:00:00Z')
const MIN = 60_000
const ago = (min: number) => new Date(NOW - min * MIN).toISOString()

beforeEach(() => {
  process.env.RESEND_API_KEY = 'test'
  Object.assign(mail, { answer: { data: { id: 'em_7' }, error: null }, sent: 0 })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

describe('what is written down when an email goes', () => {
  const send = async (over: Record<string, unknown> = {}) => (await import('@/lib/email/send')).sendEmail({ to: 'a@example.com', subject: 's', react: createElement('p', null, 'x'), dedupe: 'booking-confirmed/b1', ...over })

  test('its name and the mail service\'s number for it, once', async () => {
    const d = moneyDb({ sent_emails: [] })
    ctx.client = d.client
    expect(await send()).toEqual({ ok: true, id: 'em_7' })
    mail.answer = { data: { id: 'em_8' }, error: null }
    await send()
    expect(d.tables.sent_emails).toEqual([{ name: 'booking-confirmed/b1', email_id: 'em_7' }])
  })

  test('nothing for one that did not go, and nothing for an email with no name', async () => {
    const d = moneyDb({ sent_emails: [] })
    ctx.client = d.client
    mail.answer = { data: null, error: { message: 'The to address is not valid' } }
    expect((await send()).ok).toBe(false)
    mail.answer = { data: { id: 'em_9' }, error: null }
    expect((await send({ dedupe: undefined })).ok).toBe(true)
    expect(d.tables.sent_emails).toEqual([])
  })

  test('a record that cannot be written never turns an email that went into one that did not', async () => {
    ctx.client = null
    expect(await send()).toEqual({ ok: true, id: 'em_7' })
  })
})

describe('marked as sent, and never sent', () => {
  const seed = (mark: string | null, proven = false) => moneyDb({
    bookings: [{ id: 'b1', operator_email_sent_at: mark }],
    sent_emails: proven ? [{ name: 'operator-alert/b1' }] : [],
  })
  const ask = (d: ReturnType<typeof seed>, markedAt: string) => whatBecameOf(d.client, { name: 'operator-alert/b1', id: 'b1', column: 'operator_email_sent_at', markedAt, now: NOW })

  test('some minutes old with nothing to show for it: the mark comes off, once, and the caller sends it', async () => {
    const d = seed(ago(6))
    expect(await Promise.all([ask(d, ago(6)), ask(d, ago(6))])).toEqual(['never', 'unsure'])
    expect(d.tables.bookings[0].operator_email_sent_at).toBeNull()
  })

  test.each([
    ['it has its proof', ago(6), true, 'went'],
    ['it is minutes old and has its proof already', ago(1), true, 'went'],
    ['it is only minutes old: it may be going out now, and it may never have left', ago(4), false, 'unsure'],
    ['it is so old that a second one would really arrive', ago(21 * 60), false, 'went'],
  ])('left alone: %s', async (_why, mark, proven, says) => {
    const d = seed(mark, proven)
    expect(await ask(d, mark)).toBe(says)
    expect(d.tables.bookings[0].operator_email_sent_at).toBe(mark)
  })

  test('left alone when nobody can say, and when another request has marked it since', async () => {
    const d = seed(ago(6))
    d.failing.select.add('sent_emails')
    expect(await ask(d, ago(6))).toBe('unsure')
    const moved = seed(ago(1))
    expect(await ask(moved, ago(6))).toBe('unsure')
    expect(moved.tables.bookings[0].operator_email_sent_at).toBe(ago(1))
  })
})

// A request hung over its email for so long that the job took the mark for an old one, sent the email and marked it
// again. Then the request gave up, and took off the job's mark: an email that went, and nothing to say so.
describe('taking a mark off again', () => {
  const column = 'operator_email_sent_at'
  const [mine, theirs] = [ago(9), ago(1)]

  test('only the one this request made', async () => {
    const d = moneyDb({ bookings: [{ id: 'b1', status: 'paid', [column]: null }], sent_emails: [] })
    expect(await claimEmailChannel(d.client, 'b1', column, 'bookings', { requireStatus: 'paid', at: mine })).toBe('claimed')
    expect(d.tables.bookings[0][column]).toBe(mine)
    d.tables.bookings[0][column] = theirs
    await releaseEmailChannel(d.client, 'b1', column, 'bookings', mine)
    expect(d.tables.bookings[0][column]).toBe(theirs)
    await releaseEmailChannel(d.client, 'b1', column, 'bookings', theirs)
    expect(d.tables.bookings[0][column]).toBeNull()
  })

  test('and every sender says which that is', async () => {
    const { readFileSync } = await import('node:fs')
    for (const [file, claims] of [['lib/email/booking.ts', 2], ['lib/email/cancellation.ts', 2], ['lib/email/gift-card.ts', 2]] as const) {
      const src = readFileSync(file, 'utf8')
      const takes = Array.from(src.matchAll(/await claimEmailChannel\(([^;\n]*)\)/g), (m) => m[1])
      const gives = Array.from(src.matchAll(/await releaseEmailChannel\(([^;\n]*)\)/g), (m) => m[1])
      expect([takes.length, gives.length], file).toEqual([claims, claims])
      for (const args of [...takes, ...gives]) expect(args, file).toMatch(/\bat\b/)
    }
  })
})
