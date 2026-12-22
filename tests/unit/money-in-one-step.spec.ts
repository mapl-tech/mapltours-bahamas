import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { moneyRpc } from '../stubs/money-db'

/**
 * Migration 049: money that moves together is written together.
 *
 * The functions were run on Postgres 17 itself, every branch, every repeat, and thirty carts at once on one card
 * (Dec 21 2026). What is held here is what a later edit could lose without any other test seeing it: that each locks
 * before it reads, in one order, that each can be asked again, that nobody but the server may call them, and that the
 * pretend ones the other tests use answer in the same words.
 */

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/049_money_in_one_step.sql'), 'utf8')
const code = sql.replace(/--.*$/gm, '')
const body = (fn: string) => {
  const at = code.indexOf(`create or replace function public.${fn}(`)
  expect(at, fn).toBeGreaterThan(-1)
  return code.slice(at, code.indexOf('\n$$;', at))
}
const FUNCTIONS = { gift_hold: 'text, uuid, numeric', gift_unmark: 'uuid', gift_release: 'uuid, uuid', gift_settle: 'uuid, numeric', gift_refund: 'uuid, numeric', coupon_use: 'uuid, uuid, text, numeric', gift_pay: 'uuid, uuid, uuid, text, numeric' }
const NAMES = Object.keys(FUNCTIONS) as (keyof typeof FUNCTIONS)[]

describe('migration 049', () => {
  test.each(NAMES)('%s: the server alone may call it, and it runs as its owner on the public tables', (fn) => {
    const args = FUNCTIONS[fn]
    expect(code).toContain(`revoke all on function public.${fn}(${args}) from public, anon, authenticated;`)
    expect(code).toContain(`grant execute on function public.${fn}(${args}) to service_role;`)
    expect(body(fn)).toContain('security definer')
    expect(body(fn)).toContain('set search_path = public')
  })

  test('each is called by its name written out, which is how the launch check finds what a new database must have', () => {
    const src = ['lib/gift-redemption.ts', 'lib/coupon-redemption.ts'].map((p) => readFileSync(join(process.cwd(), p), 'utf8')).join('\n')
    const called = Array.from(src.matchAll(/\.rpc\(\s*['"]([a-z_][a-z0-9_]*)['"]/g), (m) => m[1])
    expect(Array.from(new Set(called)).sort()).toEqual([...NAMES].sort())
    expect(readFileSync(join(process.cwd(), 'scripts/setup-supabase.mjs'), 'utf8')).toContain("src.matchAll(/\\.rpc\\(\\s*['\"]([a-z_][a-z0-9_]*)['\"]/g)")
  })

  test('the lines of an order: the server alone, by its name written out in the one place that writes them', () => {
    expect(code).toContain('revoke all on function public.order_lines(uuid, uuid, jsonb) from public, anon, authenticated;')
    expect(code).toContain('grant execute on function public.order_lines(uuid, uuid, jsonb) to service_role;')
    expect(readFileSync(join(process.cwd(), 'lib/booking-items.ts'), 'utf8')).toContain("supabase.rpc('order_lines', {")
    const src = body('order_lines')
    const lock = src.indexOf('from public.bookings b where b.id = p_booking for update;')
    const name = src.indexOf('exists (select 1 from public.closed_attempts a where a.id = p_attempt)')
    expect(lock).toBeGreaterThan(-1)
    expect(name).toBeGreaterThan(lock)
    expect(src.indexOf("if st is distinct from 'pending' then")).toBeGreaterThan(name)
    expect(src.indexOf('perform public.replace_booking_items(p_booking, p_items);')).toBeGreaterThan(src.indexOf("return 'not_pending'"))
  })

  // A late request put the old hotel back on a booking the guest had corrected and paid for, and took their reward. Raced
  // on Postgres 17: 1,445 rounds of 3,000 wrong without these, none of 6,000 with them (Dec 21 2026).
  test('nothing is written, and no reward held, under a name that has been closed, whoever is late with it', () => {
    expect(code.replace(/\s+/g, ' ')).toContain('create trigger bookings_closed_attempt before insert or update of attempt_id on public.bookings for each row when (new.attempt_id is not null) execute function public.refuse_closed_attempt();')
    expect(code.replace(/\s+/g, ' ')).toContain("create trigger user_rewards_closed_attempt before update of used_on_booking_id on public.user_rewards for each row when (new.status = 'reserved' and new.used_on_booking_id is not null) execute function public.refuse_reward_for_closed_attempt();")
    for (const fn of ['refuse_closed_attempt', 'refuse_reward_for_closed_attempt']) {
      expect(body(fn), fn).toMatch(/closed_attempts a[\s\S]*raise exception 'closed_attempt';/)
      expect(code).toContain(`revoke all on function public.${fn}() from public, anon, authenticated;`)
    }
    expect(readFileSync(join(process.cwd(), 'lib/open-order.ts'), 'utf8')).toContain("includes('closed_attempt')")
  })

  test('the mark of a card comes off only a waiting booking that holds nothing of it', () => {
    expect(body('gift_unmark')).toMatch(/for update;\s+update public\.bookings b set gift_card_id = null, gift_card_amount = null\s+where b\.id = p_booking and b\.status = 'pending'\s+and not exists \(select 1 from public\.gift_card_redemptions d where d\.booking_id = p_booking and d\.status in \('reserved', 'spent'\)\);/)
  })

  test('the booking is locked first, then the card, before anything is written', () => {
    for (const fn of ['gift_hold', 'gift_release', 'gift_settle', 'gift_refund'] as const) {
      const src = body(fn)
      const booking = src.search(/from public\.bookings b where b\.id = [\w.]+ for update/)
      const card = src.search(/from public\.gift_cards g where g\.(id|code) = [\w.]+ for update/)
      const firstWrite = src.search(/\b(insert into|update) public\./)
      expect(booking, fn).toBeGreaterThan(-1)
      expect(card, fn).toBeGreaterThan(booking)
      expect(firstWrite, fn).toBeGreaterThan(card)
    }
    expect(body('gift_pay').search(/from public\.bookings b where b\.id = p_booking for update/)).toBeLessThan(body('gift_pay').search(/\bupdate public\./))
    expect(body('coupon_use').search(/from public\.coupons c where c\.id = p_coupon for update/)).toBeLessThan(body('coupon_use').search(/insert into/))
  })

  test('each can be asked again: what has happened already is an answer, not a second helping', () => {
    expect(body('gift_hold')).toMatch(/status in \('reserved', 'spent'\);\s+if found then/)
    expect(body('gift_release')).toMatch(/if st in \('paid', 'refunded'\) then\s+return 0;/)
    expect(body('gift_settle')).toMatch(/if r\.status = 'spent' or r\.refunded is not null then\s+return 'settled';/)
    expect(body('gift_refund')).toMatch(/if r\.refunded is not null then\s+return query select 'already'/)
    expect(body('coupon_use')).toMatch(/on conflict \(booking_id\) where booking_id is not null do nothing;\s+if not found then\s+return 'already';/)
    expect(body('gift_pay')).toContain("case when st = 'paid' then 'already' else 'not_pending' end")
  })

  test('a card is never written below nothing', () => {
    expect(body('gift_hold')).toContain('take := least(c.balance, p_total);')
    expect(body('gift_settle')).toContain('where g.id = r.gift_card_id and g.balance >= r.amount;')
  })

  test.each(['sent_emails', 'closed_attempts'])('%s is closed to every browser', (table) => {
    expect(code).toContain(`alter table public.${table} enable row level security;`)
    expect(code).toContain(`revoke all on public.${table} from anon, authenticated;`)
  })

  // Read after the booking is locked: whoever closed the name did it before looking for the booking, so either this sees
  // the name closed, or they wait for this to finish and find the trip paid for.
  test.each(['gift_hold', 'gift_pay'] as const)('%s takes nothing under a name that has been closed, and looks once the booking is locked', (fn) => {
    const src = body(fn)
    const look = src.indexOf('exists (select 1 from public.closed_attempts a where a.id = name)')
    expect(look).toBeGreaterThan(src.search(/b\.attempt_id into [^;]*from public\.bookings b where b\.id = p_booking for update;/))
    expect(look).toBeLessThan(src.search(/\b(insert into|update) public\./))
  })

  test('a partner is locked before their code, as the referral desk locks them', () => {
    const src = body('coupon_use')
    expect(src.indexOf('for key share')).toBeGreaterThan(-1)
    expect(src.indexOf('for key share')).toBeLessThan(src.search(/from public\.coupons c where c\.id = p_coupon for update/))
    const desk = readFileSync(join(process.cwd(), 'supabase/migrations/045_referrals.sql'), 'utf8')
    const status = desk.slice(desk.indexOf('function public.set_referral_code_status('))
    expect(status.indexOf('from public.referrers where id = p_referrer for update')).toBeLessThan(status.indexOf('from public.coupons where id = p_coupon'))
  })

  test('the pretend ones the tests use are the same seven, and every answer they can give is one the migration gives', () => {
    expect(moneyRpc({}).outcomes.sort()).toEqual([...NAMES].sort())
    const stub = readFileSync(join(process.cwd(), 'tests/stubs/money-db.ts'), 'utf8')
    const said = (src: string) => Array.from(new Set(Array.from(src.matchAll(/(?:return |say\(|outcome: |\? |: )'([a-z_]+)'/g), (m) => m[1])))
    const words = said(stub.slice(stub.indexOf('const functions:'), stub.indexOf('/** Every call made, in order. */')))
    expect(words).toHaveLength(24)
    for (const w of words) expect(code, w).toContain(`'${w}'`)
  })
})
