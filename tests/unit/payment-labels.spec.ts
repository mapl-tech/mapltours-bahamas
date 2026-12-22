import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { STATEMENT_SUFFIX } from '@/lib/payment-labels'

// The owner, Dec 22 2026: "yes, add the Bahamas label". The Stripe account the sister sites share prints "MAPL TOURS" on
// a card statement; Stripe joins a payment's suffix to it with "* " and allows 22 characters in all, so this site's
// charges read "MAPL TOURS* BAHAMAS" and a guest knows them from a sister site's.
describe('the card statement names this site', () => {
  it('fits after the shared account\'s prefix, in the characters Stripe allows', () => {
    expect(STATEMENT_SUFFIX).toBe('BAHAMAS')
    expect(STATEMENT_SUFFIX).toMatch(/^[A-Z0-9 ]+$/)
    expect(`MAPL TOURS* ${STATEMENT_SUFFIX}`.length).toBeLessThanOrEqual(22)
  })

  it('is on every payment this site makes: the ride, tour and gift card checkouts', () => {
    for (const f of ['app/api/transfers/checkout/route.ts', 'app/api/checkout/route.ts', 'app/api/gifts/checkout/route.ts']) {
      expect(readFileSync(f, 'utf8'), f).toContain('statement_descriptor_suffix: STATEMENT_SUFFIX')
    }
  })
})
