import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { awaitPayment, awaitedPayment, paymentHeard } from '../../lib/unsettled-payment'

/**
 * One trip is paid for once (Dec 17 2026; the owner: "There can be no mistakes to the booking flow, money flow or
 * webhooks"). A guest whose card was charged while the phone lost Stripe's answer was charged again when they tapped
 * Pay a second time, or loaded the page again. The server's half is in checkout-paths.spec.ts and
 * transfers-checkout-paths.spec.ts ("the page names a booking it has already paid for"); this is the page's half.
 */

const ID = '3bdec877-54f4-455c-a15c-07d12dc78070'
const OTHER = 'a4c1a5a6-9618-4974-8817-d51baceb779d'
const NOW = Date.UTC(2026, 11, 17, 18, 0)
const HOUR = 3_600_000

describe('the payment a tab is waiting to hear about', () => {
  let kept: Map<string, string>
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) }, removeItem: (k: string) => { kept.delete(k) } }
  beforeEach(() => { kept = new Map(); vi.stubGlobal('window', { sessionStorage: storage }) })
  afterEach(() => { vi.unstubAllGlobals() })

  test('kept from the Pay tap until the tab hears, for tours and rides apart', () => {
    awaitPayment('tour', ID, NOW)
    expect(awaitedPayment('tour', NOW + 60_000)).toBe(ID)
    expect(awaitedPayment('transfer', NOW)).toBeNull()
    paymentHeard('transfer')
    expect(awaitedPayment('tour', NOW)).toBe(ID)
    paymentHeard('tour')
    expect(awaitedPayment('tour', NOW)).toBeNull()
  })

  test('a day at most', () => {
    awaitPayment('tour', ID, NOW)
    expect(awaitedPayment('tour', NOW + 24 * HOUR)).toBe(ID)
    expect(awaitedPayment('tour', NOW + 24 * HOUR + 1)).toBeNull()
    expect(awaitedPayment('tour', NOW - HOUR)).toBeNull() // a clock moved back: not trusted
  })

  test('a confirmation lets go of its own booking only', () => {
    awaitPayment('tour', ID)
    paymentHeard('tour', `MAPL-${OTHER.slice(0, 8).toUpperCase()}`)
    expect(awaitedPayment('tour')).toBe(ID)
    paymentHeard('tour', 'MAPL-3BDEC877')
    expect(awaitedPayment('tour')).toBeNull()
  })

  test('an id and nothing else is kept, and nothing but an id is read back', () => {
    awaitPayment('tour', 'pi_123_secret_456')
    expect(kept.size).toBe(0)
    awaitPayment('tour', ID, NOW)
    expect(JSON.parse(Array.from(kept.values())[0])).toEqual({ id: ID, at: NOW })
    for (const junk of ['', '{', 'null', '[]', '"x"', JSON.stringify({ id: 'x', at: NOW }), JSON.stringify({ id: ID }), JSON.stringify({ id: ID, at: 'soon' })]) {
      kept.set('mapl-unsettled:tour', junk)
      expect(awaitedPayment('tour', NOW), junk).toBeNull()
    }
  })

  test('where the browser refuses storage, or there is no browser, nothing is kept and nothing throws', () => {
    const no = () => { throw new Error('denied') }
    for (const w of [{ get sessionStorage(): never { throw new Error('denied') } }, { sessionStorage: { getItem: no, setItem: no, removeItem: no } }, undefined]) {
      vi.stubGlobal('window', w)
      expect(() => { awaitPayment('tour', ID); paymentHeard('tour'); paymentHeard('tour', 'MAPL-3BDEC877') }).not.toThrow()
      expect(awaitedPayment('tour')).toBeNull()
    }
  })
})

describe('both checkout pages', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
  const PAGES = [
    ['tour', 'components/checkout/one-page/OnePageCheckout.tsx', 'app/checkout/confirm/ConfirmClient.tsx'],
    ['transfer', 'components/transfers/one-page/OnePageTransfersCheckout.tsx', 'app/transfers/confirm/ConfirmClient.tsx'],
  ] as const

  test.each(PAGES)('%s: Pay sends its own request, which ends the quiet save and starts the wait', (kind, page) => {
    const src = read(page)
    const pay = src.slice(src.indexOf('const payIntent = useCallback'), src.indexOf('const onPaid = useCallback'))
    // The flag goes up before the request goes out, so a save timed to land during the payment never leaves.
    expect(pay.indexOf('autoSaved.current = true')).toBeGreaterThan(-1)
    expect(pay.indexOf('autoSaved.current = true')).toBeLessThan(pay.indexOf('await createIntent(opts)'))
    expect(pay).toContain(`if ('clientSecret' in res) awaitPayment('${kind}', res.bookingId)`)
    expect(pay).toContain(`if ('navigate' in res) paymentHeard('${kind}')`)
    expect(src).toContain('createIntent={payIntent}')
    expect(src).not.toContain('createIntent={createIntent}')
    expect(src).toContain(`const onPaid = useCallback(() => paymentHeard('${kind}'), [])`)
    expect(src).toContain('onPaid={onPaid}')
  })

  test.each(PAGES)('%s: the next page load names that booking, and says so when it was paid', (kind, page) => {
    const src = read(page)
    expect(src).toContain(`createIntentSession<IntentResult>(awaitedPayment('${kind}'), { unheard: unheardOrders('${kind}') })`)
    expect(src).toContain("if ('navigate' in res) setPaidUrl(res.navigate)")
    expect(src).toMatch(/\{paidUrl \? <PaidAlready href=\{paidUrl\} \/> : <DeferredPaymentPanel/)
  })

  test.each(PAGES)('%s: its confirmation page is the tab hearing', (kind, _page, confirm) => {
    expect(read(confirm)).toContain(`paymentHeard('${kind}', bookingRef)`)
  })

  test('put back from the browser\'s memory after paying, a checkout loads fresh; after anything else it is as it was left', () => {
    const hook = read('components/checkout/one-page/useFreshAfterPaying.ts')
    expect(hook).toContain('if (e.persisted && isPaymentInFlight()) window.location.reload()')
    for (const [, page] of PAGES) expect(read(page), page).toContain('  useFreshAfterPaying()')
    // The lock it reads: held by the panel from the tap, let go on a decline or an error, kept once paid.
    const panel = read('components/checkout/one-page/DeferredPaymentPanel.tsx')
    expect(panel).toContain('setPaymentInFlight(b)')
    expect(panel).toMatch(/if \(!leaving\.current\) \{\s*busyRef\.current = false\s*setBusy\(false\)/)
  })

  test('a gift card: the payment already tried is asked about before another card is made, and nothing is left mid-payment', () => {
    const src = read('components/GiftCardsView.tsx')
    const buy = src.slice(src.indexOf('async function startPurchase()'))
    expect(buy.indexOf('await paidAlready(tried.current)')).toBeGreaterThan(-1)
    expect(buy.indexOf('await paidAlready(tried.current)')).toBeLessThan(buy.indexOf("fetch('/api/gifts/checkout'"))
    // Unknown is not "no": without Stripe's word, no second card is made.
    expect(buy).toContain("if (paid === 'unknown') { setError(")
    expect(src).toContain("if (pi.status !== 'succeeded' && pi.status !== 'processing') return false")
    expect(src).toContain('onProcessingChange={(busy) => { setPaying(busy); if (busy) tried.current = clientSecret }}')
    expect(src).toContain('disabled={paying}')
  })

  test('both routes ask before any code or price, and again once the new row is in', () => {
    for (const route of ['app/api/checkout/route.ts', 'app/api/transfers/checkout/route.ts']) {
      const src = read(route)
      const first = src.indexOf('await namedBooking(createServiceClient(), request, named)')
      // The second time in one read with the step that ends the earlier order, whatever state it is in: looked for among
      // the unpaid only, one the webhook had just marked paid was not seen, and the trip was sold again (Dec 21 2026).
      const second = src.indexOf('await retireEarlier(supabase, request, stripe.paymentIntents')
      expect(first, route).toBeGreaterThan(-1)
      // The orders it never heard about are asked after before that, and ended with the rest.
      const unheard = src.indexOf('await unheardBookings(createServiceClient(), { names: body.unheard,')
      expect(unheard, route).toBeGreaterThan(-1)
      expect(unheard).toBeLessThan(first)
      expect(src.slice(second, second + 400)).toContain('unheard: unheard.rows')
      expect(first).toBeLessThan(src.indexOf('await resolveCoupon('))
      // Once this order's own row and lines are in: the page may have moved on from this request, which then ends nothing.
      const row = src.indexOf('await openOrder(supabase, {')
      const lines = src.indexOf('await writeOrderLines(supabase, {')
      expect(row, route).toBeGreaterThan(-1)
      expect(lines).toBeGreaterThan(row)
      expect(second).toBeGreaterThan(lines)
    }
  })
})
