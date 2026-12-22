import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { sendGiftCardEmails } from '@/lib/email/gift-card'
import { moneyDb, type Row } from '../stubs/money-db'

/**
 * The office's Re-send really sends (Dec 21 2026).
 *
 * A gift card's email has a name, so that a repeat of the same one is dropped by Resend and nobody gets two. Pressed by
 * the office, "Re-send" asked for the same email under the same name: Resend sent nothing, answered with the first one's
 * number, and the desk said "MAPL-… was sent again to …" about a friend still waiting. So what is counted here is what
 * was DELIVERED, by a Resend that drops a repeat as the real one does (tests/stubs/resend-stub).
 */

const mail = vi.hoisted(() => ({ stub: null as null | ReturnType<typeof import('../stubs/resend-stub')['resendStub']> }))
vi.mock('resend', async () => { const { resendStub } = await import('../stubs/resend-stub'); mail.stub = resendStub(); return { Resend: mail.stub.Resend } })
const ctx = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ctx.client }))
vi.hoisted(() => { process.env.RESEND_API_KEY = 'test' })

let d: ReturnType<typeof moneyDb>
const card = () => d.tables.gift_cards[0] as Row
const toFriend = () => mail.stub!.delivered.filter((m) => m.to === card().recipient_email)

beforeEach(() => {
  mail.stub!.reset()
  d = moneyDb({
    sent_emails: [],
    gift_cards: [{
      id: 'g1', code: 'MAPL-ACDE-FHJK', initial_amount: 100, balance: 100, currency: 'USD', status: 'active', recipient_name: 'Sam', recipient_email: 'sam@example.com', purchaser_name: 'Alex',
      purchaser_email: 'alex@example.com', message: null, expires_at: null, delivered_at: null, receipt_sent_at: null,
    }],
  })
  ctx.client = d.client
  for (const m of ['error', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

describe('delivering a gift card', () => {
  test('once, however often the webhook, the buyer\'s page and the job ask', async () => {
    expect(await sendGiftCardEmails('g1')).toEqual({ recipient: 'sent', purchaser: 'sent' })
    for (let i = 0; i < 3; i++) expect(await sendGiftCardEmails('g1')).toEqual({ recipient: 'skipped', purchaser: 'skipped' })
    expect(mail.stub!.delivered.map((m) => m.to)).toEqual(['sam@example.com', 'alex@example.com'])
    expect(toFriend()[0].text).toContain('MAPL-ACDE-FHJK')
  })

  test('Re-send is a second delivery, each time it is pressed, and the buyer gets no second receipt', async () => {
    await sendGiftCardEmails('g1')
    expect(await sendGiftCardEmails('g1', { again: '2027-01-12T18:00:00.000Z' })).toEqual({ recipient: 'sent', purchaser: 'skipped' })
    await sendGiftCardEmails('g1', { again: '2027-01-12T18:01:00.000Z' })
    expect(toFriend()).toHaveLength(3)
    expect(mail.stub!.delivered.filter((m) => m.to === 'alex@example.com')).toHaveLength(1)
  })

  test('one that does not go says so, and what was delivered before stays on record', async () => {
    await sendGiftCardEmails('g1')
    const mark = card().delivered_at
    mail.stub!.trouble = ['refused']
    expect((await sendGiftCardEmails('g1', { again: 'x' })).recipient).toBe('failed')
    expect([card().delivered_at, toFriend().length]).toEqual([mark, 1])
  })

  test('a card whose first email never went is delivered by it, and the job then has nothing to do', async () => {
    expect((await sendGiftCardEmails('g1', { again: 'x' })).recipient).toBe('sent')
    expect(card().delivered_at).toEqual(expect.any(String))
    // The proof the job looks for (lib/unfinished): without it, it would deliver the card once more.
    expect(d.tables.sent_emails.map((r) => r.name)).toContain('gift-delivered/g1')
  })

  test('a corrected address, sent there and back within a day, reaches both each time', async () => {
    await sendGiftCardEmails('g1')
    for (const [to, again] of [['right@example.com', 'a'], ['sam@example.com', 'b']]) {
      Object.assign(card(), { recipient_email: to, delivered_at: null })
      expect((await sendGiftCardEmails('g1', { again })).recipient).toBe('sent')
    }
    expect(mail.stub!.delivered.map((m) => m.to).filter((t) => t !== 'alex@example.com')).toEqual(['sam@example.com', 'right@example.com', 'sam@example.com'])
  })
})
