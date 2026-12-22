import { beforeEach, describe, expect, test, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

/**
 * An office page whose list could not be read says so (Dec 21 2026).
 *
 * The refunds page drew an empty list, which says that nobody is waiting for their money, and the bookings page "no
 * upcoming trips yet". Neither is what a database that did not answer has said.
 */

const db = vi.hoisted(() => ({ down: 0, asked: 0 }))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`) }, useRouter: () => ({ refresh: () => {} }) }))
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }) }))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const answer = () => {
        if (table === 'admins') return { data: { user_id: 'u1' }, error: null }
        db.asked++
        return db.down-- > 0 ? { data: null, error: { message: 'statement timeout' } } : { data: [], error: null }
      }
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'neq', 'order', 'limit', 'in', 'is']) q[m] = () => q
      q.maybeSingle = async () => { const a = answer(); return { data: Array.isArray(a.data) ? null : a.data, error: a.error } }
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok)
      return q
    },
  }),
}))

import RefundsPage from '@/app/admin/refunds/page'
import BookingsPage from '@/app/admin/bookings/page'
import DispatchPage from '@/app/admin/dispatch/[id]/page'

const words = async (page: Promise<React.ReactElement>) => renderToStaticMarkup(await page).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const PAGES = [
  ['refunds', () => RefundsPage(), /cannot say whether anybody is waiting/],
  ['bookings', () => BookingsPage({ searchParams: {} } as never), /bookings could not be read just now/],
  ['one booking', () => DispatchPage({ params: { id: '5e5e5e5e-0000-4000-8000-000000000000' } }), /This booking could not be read/],
] as const

beforeEach(() => { db.down = 0; db.asked = 0; vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('an office page over a database that does not answer', () => {
  test.each(PAGES)('%s: said, never drawn as an empty list', async (_l, page, said) => {
    db.down = 9
    expect(await words(page() as Promise<React.ReactElement>)).toMatch(said)
  })

  test.each(PAGES)('%s: one blip is asked again, and the page is as ever', async (_l, page, said) => {
    db.down = 1
    expect(await words(page() as Promise<React.ReactElement>)).not.toMatch(said)
    expect(db.asked).toBeGreaterThan(1)
  })
})
