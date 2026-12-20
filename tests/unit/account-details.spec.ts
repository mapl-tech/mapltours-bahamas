import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { withAccountDetails } from '../../lib/account-details'

/** A signed-in guest's checkout starts from their account (Dec 17 2026): a booking joins the account by its email. */
const EMPTY = { firstName: '', lastName: '', email: '', phone: '', specialRequests: '' }
const ana = { email: 'ana@example.com', user_metadata: { full_name: '  Ana  María Morales ' } }

describe('a signed-in guest at checkout', () => {
  test('their email and name are already there; nothing else is guessed', () => {
    expect(withAccountDetails(EMPTY, ana)).toEqual({ ...EMPTY, email: 'ana@example.com', firstName: 'Ana', lastName: 'María Morales' })
    expect(withAccountDetails(EMPTY, { email: 'ana@example.com', user_metadata: { name: 'Ana' } })).toEqual({ ...EMPTY, email: 'ana@example.com', firstName: 'Ana' })
  })

  test('never over anything typed, and never half a name beside another', () => {
    expect(withAccountDetails({ ...EMPTY, email: 'work@example.com' }, ana).email).toBe('work@example.com')
    expect(withAccountDetails({ ...EMPTY, firstName: 'Bea' }, ana)).toMatchObject({ firstName: 'Bea', lastName: '', email: 'ana@example.com' })
    expect(withAccountDetails({ ...EMPTY, lastName: 'Cruz' }, ana)).toMatchObject({ firstName: '', lastName: 'Cruz' })
    expect(withAccountDetails({ ...EMPTY, phone: '+1 555 010 0199', specialRequests: 'A child seat' }, ana)).toMatchObject({ phone: '+1 555 010 0199', specialRequests: 'A child seat' })
  })

  test('a guest with no account, or an account with no name or a strange one, gets what is true and no more', () => {
    for (const nobody of [null, undefined, {}, { email: '' }, { email: null }]) expect(withAccountDetails(EMPTY, nobody)).toEqual(EMPTY)
    for (const meta of [null, undefined, {}, { full_name: '' }, { full_name: 42 }, { full_name: null }]) {
      expect(withAccountDetails(EMPTY, { email: 'ana@example.com', user_metadata: meta as never })).toEqual({ ...EMPTY, email: 'ana@example.com' })
    }
  })

  test('both checkouts ask once, so a field the guest clears stays clear', () => {
    for (const page of ['components/checkout/one-page/OnePageCheckout.tsx', 'components/transfers/one-page/OnePageTransfersCheckout.tsx']) {
      const src = readFileSync(join(process.cwd(), page), 'utf8')
      expect(src, page).toContain("if (!user || accountRead.current) return\n    accountRead.current = true\n    setForm((f) => withAccountDetails(f, user))")
    }
  })
})
