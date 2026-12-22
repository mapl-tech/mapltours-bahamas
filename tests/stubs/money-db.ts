/**
 * Migration 049's functions over rows held in memory, for the tests of the code that calls them.
 *
 * Each is one step here because it is one transaction there. The rules are the migration's, branch for branch, and
 * `money-in-one-step.spec` holds the two files to each other's outcomes. The functions themselves were run on Postgres 17
 * with thirty carts at a time on one card (Dec 21 2026).
 */

export type Row = Record<string, unknown>
export interface MoneyTables {
  bookings?: Row[]
  gift_cards?: Row[]
  gift_card_redemptions?: Row[]
  coupons?: Row[]
  coupon_redemptions?: Row[]
  user_rewards?: Row[]
  closed_attempts?: Row[]
}

const num = (v: unknown) => Number(v ?? 0)
const cents = (v: number) => Math.round(v * 100) / 100
let seq = 0

export function moneyRpc(tables: MoneyTables) {
  const t = (name: keyof MoneyTables) => (tables[name] ??= [])
  const booking = (id: unknown) => t('bookings').find((b) => b.id === id)
  const card = (id: unknown) => t('gift_cards').find((c) => c.id === id)
  const now = () => new Date().toISOString()
  const rows = (id: unknown) => t('gift_card_redemptions').filter((r) => r.booking_id === id)
  /** Its request was given up on: nothing may be paid for under its name. */
  const closed = (b: Row | undefined) => !!b?.attempt_id && t('closed_attempts').some((a) => a.id === b.attempt_id)
  const newest = (list: Row[]) => [...list].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]
  const move = (cardId: unknown, by: number) => {
    const c = card(cardId)
    if (!c) return
    c.balance = cents(num(c.balance) + by)
    if (c.status === 'depleted' && num(c.balance) > 0) c.status = 'active'
    else if (c.status === 'active' && num(c.balance) <= 0) c.status = 'depleted'
  }

  const functions: Record<string, (a: Row) => unknown> = {
    gift_hold({ p_code, p_booking, p_total }) {
      const say = (outcome: string, held: number | null = null, left_on_card: number | null = null, id: unknown = null) => [{ outcome, card: id, held, left_on_card }]
      const b = booking(p_booking)
      if (b?.status !== 'pending' || closed(b)) return say('not_pending')
      const c = t('gift_cards').find((x) => x.code === p_code)
      if (!c) return say('no_card')
      const live = rows(p_booking).find((r) => r.status === 'reserved' || r.status === 'spent')
      if (live && live.gift_card_id !== c.id) return say('other_card', num(live.amount), null, live.gift_card_id)
      if (!live && (c.status !== 'active' || num(c.balance) <= 0 || (c.expires_at && Date.parse(String(c.expires_at)) < Date.now()))) return say('not_usable', null, num(c.balance), c.id)
      const take = live ? num(live.amount) : Math.min(num(c.balance), num(p_total))
      if (!live) {
        t('gift_card_redemptions').push({ id: `gr_${++seq}`, gift_card_id: c.id, booking_id: p_booking, amount: take, status: 'reserved', refunded: null, created_at: now(), settled_at: null })
        move(c.id, -take)
      }
      Object.assign(b, { gift_card_id: c.id, gift_card_amount: take })
      return say('held', take, num(c.balance), c.id)
    },
    gift_release({ p_booking, p_redemption }) {
      const r = t('gift_card_redemptions').find((x) => x.status === 'reserved' && (p_redemption ? x.id === p_redemption : x.booking_id === p_booking))
      if (!r || ['paid', 'refunded'].includes(String(booking(r.booking_id)?.status))) return 0
      Object.assign(r, { status: 'released', settled_at: now() })
      move(r.gift_card_id, num(r.amount))
      return num(r.amount)
    },
    gift_unmark({ p_booking }) {
      const b = booking(p_booking)
      if (b?.status !== 'pending' || rows(p_booking).some((r) => r.status === 'reserved' || r.status === 'spent')) return false
      Object.assign(b, { gift_card_id: null, gift_card_amount: null })
      return true
    },
    gift_settle({ p_booking, p_captured }) {
      const b = booking(p_booking)
      const r = newest(rows(p_booking).filter((x) => x.status !== 'released')) ?? newest(rows(p_booking))
      if (!r) return 'none'
      if (r.status === 'spent' || r.refunded != null) return 'settled'
      if (b?.status !== 'paid') return 'not_paid'
      if (p_captured != null && num(b.total_paid) > 0 && num(p_captured) >= num(b.total_paid)) {
        if (r.status === 'reserved') { Object.assign(r, { status: 'released', settled_at: now() }); move(r.gift_card_id, num(r.amount)) }
        Object.assign(b, { gift_card_id: null, gift_card_amount: null })
        return 'returned'
      }
      if (r.status === 'reserved') { Object.assign(r, { status: 'spent', settled_at: now() }); return 'settled' }
      if (p_captured == null) return 'unknown'
      Object.assign(r, { status: 'spent', settled_at: now() })
      if (num(card(r.gift_card_id)?.balance) < num(r.amount)) return 'double_spend'
      move(r.gift_card_id, -num(r.amount))
      return 'redebited'
    },
    gift_refund({ p_booking, p_amount }) {
      const mine = rows(p_booking)
      const r = newest(mine.filter((x) => x.refunded != null)) ?? newest(mine.filter((x) => x.status === 'reserved' || x.status === 'spent'))
      if (!r || !(num(p_amount) > 0)) return [{ outcome: 'none', credited: 0 }]
      if (r.refunded != null) return [{ outcome: 'already', credited: num(r.refunded) }]
      const back = Math.min(num(p_amount), num(r.amount))
      Object.assign(r, back >= num(r.amount) ? { status: 'released' } : { status: 'spent', amount: cents(num(r.amount) - back) }, { refunded: back, settled_at: now() })
      move(r.gift_card_id, back)
      return [{ outcome: 'credited', credited: back }]
    },
    coupon_use({ p_coupon, p_booking, p_email, p_amount }) {
      const c = t('coupons').find((x) => x.id === p_coupon)
      if (!c) return 'no_coupon'
      if (t('coupon_redemptions').some((r) => r.booking_id === p_booking)) return 'already'
      t('coupon_redemptions').push({ coupon_id: p_coupon, booking_id: p_booking, email: String(p_email ?? '').trim().toLowerCase() || null, amount: num(p_amount) })
      c.uses = num(c.uses) + 1
      return c.max_uses != null && num(c.uses) > num(c.max_uses) ? 'over' : 'counted'
    },
    gift_pay({ p_booking, p_reward, p_coupon, p_email, p_coupon_amount }) {
      const say = (outcome: string, reward_used: boolean | null = null, coupon: unknown = null) => [{ outcome, reward_used, coupon }]
      const b = booking(p_booking)
      if (b?.status !== 'pending' || closed(b)) return say(b?.status === 'paid' ? 'already' : 'not_pending')
      const r = rows(p_booking).find((x) => x.status === 'reserved')
      if (!r) return say('not_held')
      if (num(b.total_paid) - num(r.amount) >= 0.5) return say('not_covered')
      Object.assign(b, { status: 'paid', paid_at: now() })
      Object.assign(r, { status: 'spent', settled_at: now() })
      let won: boolean | null = null
      if (p_reward) {
        const w = t('user_rewards').find((x) => x.id === p_reward && ['available', 'reserved'].includes(String(x.status)) && (x.used_on_booking_id == null || x.used_on_booking_id === p_booking))
        if (w) Object.assign(w, { status: 'used', used_on_booking_id: p_booking, used_at: now() })
        won = !!w
      }
      return say('paid', won, p_coupon ? functions.coupon_use({ p_coupon, p_booking, p_email, p_amount: p_coupon_amount }) : null)
    },
  }

  /** Every call made, in order. */
  const calls: { fn: string; args: Row }[] = []
  /** What the next calls of a function meet: 'refused' does nothing and errors, 'lost' does it all and errors. */
  const trouble: { fn: string; how: 'refused' | 'lost' }[] = []
  const rpc = async (fn: string, args: Row = {}) => {
    calls.push({ fn, args })
    if (!functions[fn]) throw new Error(`no such function here: ${fn}`)
    const i = trouble.findIndex((x) => x.fn === fn)
    const how = i < 0 ? null : trouble.splice(i, 1)[0].how
    const failed = { data: null, error: { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' } }
    if (how === 'refused') return failed
    const data = functions[fn](args)
    return how === 'lost' ? failed : { data, error: null }
  }
  return { rpc, calls, trouble, outcomes: Object.keys(functions) }
}

type Filter = (r: Row) => boolean

/** PostgREST's filters over the same rows, as far as the money code uses them. */
export function moneyDb(tables: Record<string, Row[]>) {
  const money = moneyRpc(tables as MoneyTables)
  /** Tables the database will not answer for: while they are here, or (`once`) at the next question only. */
  const failing = { select: new Set<string>(), update: new Set<string>(), once: [] as string[] }
  const from = (name: string) => {
    const rows = (tables[name] ??= [])
    const keep: Filter[] = []
    let patch: Row | null = null
    let insert: Row | null = null
    let max = Infinity
    let one = false
    let by: { col: string; up: boolean } | null = null
    const add = (f: Filter) => { keep.push(f); return q }
    const run = () => {
      if (insert) { if (!rows.some((r) => r.name !== undefined && r.name === insert!.name)) rows.push({ ...insert }); return { data: null, error: null } }
      const blip = patch ? -1 : failing.once.indexOf(name)
      if (blip >= 0) failing.once.splice(blip, 1)
      if (blip >= 0 || failing[patch ? 'update' : 'select'].has(name)) return { data: null, error: { message: 'canceling statement due to statement timeout' } }
      let hit = rows.filter((r) => keep.every((f) => f(r)))
      if (by) { const { col, up } = by; hit = [...hit].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (up ? 1 : -1)) }
      hit = hit.slice(0, max)
      if (patch) for (const r of hit) Object.assign(r, patch)
      const data = hit.map((r) => structuredClone(r))
      return { data: one ? (data[0] ?? null) : data, error: null }
    }
    const q = {
      select: () => q,
      update: (p: Row) => { patch = p; return q },
      upsert: (r: Row) => { insert = r; return q },
      eq: (c: string, v: unknown) => add((r) => r[c] === v),
      neq: (c: string, v: unknown) => add((r) => r[c] !== v),
      is: (c: string, v: null) => add((r) => (r[c] ?? null) === v),
      in: (c: string, v: unknown[]) => add((r) => v.includes(r[c])),
      lt: (c: string, v: string) => add((r) => r[c] != null && String(r[c]) < v),
      gte: (c: string, v: string) => add((r) => r[c] != null && String(r[c]) >= v),
      lte: (c: string, v: string) => add((r) => r[c] != null && String(r[c]) <= v),
      order: (col: string, o?: { ascending?: boolean }) => { by = { col, up: o?.ascending !== false }; return q },
      limit: (n: number) => { max = n; return q },
      maybeSingle: () => { one = true; return q },
      then: (done: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => Promise.resolve().then(run).then(done, fail),
    }
    return q
  }
  return { client: { from, rpc: money.rpc } as never, tables, failing, calls: money.calls, trouble: money.trouble }
}
