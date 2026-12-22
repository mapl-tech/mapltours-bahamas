import { describe, expect, it, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readTwice } from '@/lib/read-twice'

/**
 * A database that did not answer is not a database with nothing in it.
 *
 * supabase-js hands its error back beside the data, so `const { data } = await …` takes the one for the other and says
 * nothing. On the money path that meant emails about a trip with no trip in them, a checkout that forgot the gift card
 * it was holding, "we can't find that booking" to a guest who had just paid, an office page with no refund requests on
 * it, and a gift card the desk was told was void while it was still good for its balance (Dec 21 2026).
 *
 * So every file here takes `error` with `data`. The few that need not are named below, each with why no answer and
 * "nothing there" come to the same: a new one is written down here on purpose, or it fails.
 */

const FILES = [
  'app/api/checkout/route.ts', 'app/api/transfers/checkout/route.ts', 'app/api/gifts/checkout/route.ts', 'app/api/gifts/reveal/route.ts', 'app/api/gifts/validate/route.ts',
  'app/api/webhooks/stripe/route.ts', 'app/api/bookings/[id]/cancel/route.ts', 'app/api/unfinished/route.ts', 'app/api/dayof/route.ts',
  'app/api/admin/refunds/[id]/route.ts', 'app/api/admin/gift-cards/route.ts',
  'app/checkout/confirm/page.tsx', 'app/transfers/confirm/page.tsx', 'app/admin/refunds/page.tsx', 'app/admin/bookings/page.tsx', 'app/admin/dispatch/[id]/page.tsx',
  'lib/already-paid.ts', 'lib/retire-booking.ts', 'lib/gift-paid.ts', 'lib/gift-redemption.ts', 'lib/gift-activation.ts', 'lib/coupon-lookup.ts', 'lib/coupon-redemption.ts',
  'lib/open-order.ts', 'lib/booking-items.ts', 'lib/booking-abort.ts', 'lib/refund-finish.ts', 'lib/unfinished.ts', 'lib/dayof.ts',
  'lib/email/booking.ts', 'lib/email/cancellation.ts', 'lib/email/gift-card.ts', 'lib/email/claim.ts', 'lib/email/announce.ts',
]

const NO_ANSWER_IS_NO: Record<string, string> = {
  'app/api/admin/refunds/[id]/route.ts adminRow': 'nobody is let in on a guess',
  'app/api/admin/gift-cards/route.ts adminRow': 'the same',
  'app/admin/refunds/page.tsx adminRow': 'the same: they are asked to sign in',
  'app/admin/bookings/page.tsx adminRow': 'the same',
  'app/admin/dispatch/[id]/page.tsx adminRow': 'the same',
  'app/api/gifts/checkout/route.ts data': 'a code thought to be free is refused by its unique index',
  'app/api/webhooks/stripe/route.ts bk': 'only the words of a line in the log',
  'lib/gift-redemption.ts fresh': 'the card as it was read a moment before is what is spoken of',
  'lib/email/claim.ts taken': 'the answer is "unsure", and nobody sends on that',
}

/** Every `const { data … } = await …` over the database that leaves its `error` behind, by the name it gives the data. */
export function silentReads(src: string): string[] {
  const out: string[] = []
  for (const m of Array.from(src.matchAll(/(?:const|let)\s*\{\s*([^}]*?)\s*\}\s*=\s*await\s/g))) {
    const names = m[1]
    if (!/\bdata\b/.test(names) || /\berror\b/.test(names)) continue
    // As far as this one statement goes: `.from(…)` or `.rpc(…)` before the next one begins.
    const rest = src.slice(m.index! + m[0].length)
    const statement = rest.slice(0, rest.search(/\n\s*(?:const|let|if|return|await|for|\}|\/\/|\/\*)/) >>> 0)
    if (!/\.(from|rpc)\(/.test(statement)) continue
    out.push(names.match(/data\s*:\s*(\w+)/)?.[1] ?? 'data')
  }
  return out
}

describe('the money path looks at whether the database answered', () => {
  it('in every file, but for the reads named above', () => {
    const found = FILES.flatMap((f) => silentReads(readFileSync(join(process.cwd(), f), 'utf8')).map((name) => `${f} ${name}`))
    expect(Array.from(new Set(found)).sort()).toEqual(Object.keys(NO_ANSWER_IS_NO).sort())
  })

  it('and this can tell', () => {
    expect(silentReads(`const { data: rows } = await svc\n  .from('bookings').select('*')\n`)).toEqual(['rows'])
    expect(silentReads(`const { data } = await supabase.rpc('gift_pay', {})\n`)).toEqual(['data'])
    expect(silentReads(`const { data: rows, error } = await svc.from('bookings').select('*')\n`)).toEqual([])
    expect(silentReads(`const { data: { user } } = await session.auth.getUser()\nconst x = svc.from('bookings')\n`)).toEqual([])
  })
})

describe('one more try before saying so', () => {
  const answers = (...list: { data: string | null; error: { message: string } | null }[]) => { let n = 0; return { read: async () => list[Math.min(n++, list.length - 1)], asked: () => n } }

  test('an answer is taken at once, a blip is asked about again, and a database that stays down is said to be', async () => {
    const well = answers({ data: 'a', error: null })
    expect([(await readTwice(well.read)).data, well.asked()]).toEqual(['a', 1])
    const blip = answers({ data: null, error: { message: 'timeout' } }, { data: 'a', error: null })
    expect([await readTwice(blip.read), blip.asked()]).toEqual([{ data: 'a', error: null }, 2])
    const down = answers({ data: null, error: { message: 'timeout' } })
    expect([await readTwice(down.read), down.asked()]).toEqual([{ data: null, error: { message: 'timeout' } }, 2])
  })

  test('nothing there is an answer', async () => {
    const none = answers({ data: null, error: null })
    expect([await readTwice(none.read), none.asked()]).toEqual([{ data: null, error: null }, 1])
  })
})
