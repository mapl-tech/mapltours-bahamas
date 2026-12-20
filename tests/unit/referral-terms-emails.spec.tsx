import { describe, test, expect } from 'vitest'
import { createElement } from 'react'
import { render } from '@react-email/render'
import { referralTerms } from '@/lib/referrals/terms'
import ReferralInvite from '@/emails/ReferralInvite'
import ReferralPayoutAccount from '@/emails/ReferralPayoutAccount'
import ReferralPaid from '@/emails/ReferralPaid'
import { CANCELLATION_WINDOW_HOURS } from '@/lib/refund-pricing'
import { MAX_LIVE_CODES, MIN_PAYOUT_USD, PAYOUT_ACCOUNT_HOLD_HOURS, REFERRAL_DISCOUNT_PERCENT, TERMS_VERSION } from '@/lib/referrals/rules'

/**
 * The referral terms (a draft for the owner's approval) and the three
 * referral emails: every figure from the rules, the house rules for copy (no
 * em or en dashes, "MAPL Tours Bahamas" in full, never "collect you"), and no
 * account number, routing number or guest detail anywhere. Made-up people.
 */

const HOUSE = (text: string) => {
  expect(text).not.toMatch(/[–—]/)
  expect(text).not.toMatch(/MAPL Tours(?! Bahamas)/)
  expect(text).not.toMatch(/collect you/i)
}

describe('the terms', () => {
  const t = referralTerms(3)
  const all = t.map((s) => `${s.title}. ${s.body}`).join(' ')
  test('every figure is the rules’', () => {
    expect(all).toContain(`up to ${MAX_LIVE_CODES} codes`)
    expect(all).toContain(`${REFERRAL_DISCOUNT_PERCENT}% off`)
    expect(all).toContain('You earn 3% of what the guest pays')
    expect(all).toContain(`${CANCELLATION_WINDOW_HOURS}-hour cancellation window`)
    expect(all).toContain(`under US$${MIN_PAYOUT_USD}`)
    expect(all).toContain(`${PAYOUT_ACCOUNT_HOLD_HOURS / 24} days after it is added`)
    // Monthly, on the 1st (the owner's rule).
    expect(all).toContain('once a month, on the 1st')
    expect(all).not.toMatch(/Monday/)
    expect(referralTerms(2.5).map((s) => s.body).join(' ')).toContain('You earn 2.5% of what the guest pays')
  })
  test('a creator must say they earn from the code, and the version names the words agreed to', () => {
    const sharing = t.find((s) => s.title === 'Sharing your codes')!.body
    expect(sharing).toContain('When you share your code in a post, a story or a video, say clearly that you earn a commission, for example with #ad or "I earn a commission when you book with my code".')
    expect(TERMS_VERSION).toBe('2026-11-28')
  })
  test('it promises what the code keeps, and says where bank details go', () => {
    expect(all).toMatch(/cancelled or refunded earns nothing/)
    expect(all).toMatch(/still paid/)
    expect(all).toMatch(/straight to Wise/)
    HOUSE(all)
  })
})

describe('the emails', () => {
  test('the invitation names the address to sign in with and the real rates', async () => {
    const html = await render(createElement(ReferralInvite, { firstName: 'Ann', email: 'ann@example.com', discountPercent: '5%', commissionPercent: '3%', pageUrl: 'https://mapltoursbahamas.com/referrals', supportEmail: 'contact@mapltoursbahamas.com' }))
    const text = await render(createElement(ReferralInvite, { firstName: 'Ann', email: 'ann@example.com', discountPercent: '5%', commissionPercent: '3%', pageUrl: 'https://mapltoursbahamas.com/referrals', supportEmail: 'contact@mapltoursbahamas.com' }), { plainText: true })
    expect(text).toContain('ann@example.com')
    expect(text).toContain('5% off airport rides and tours')
    expect(text).toContain('You earn 3% of what they pay')
    expect(html).toContain('href="https://mapltoursbahamas.com/referrals"')
    expect(html).not.toMatch(/token=|\?t=|secret/i)
    // Paid monthly, on the 1st: the invitation says the terms' day, never Monday.
    expect(text).toContain('We pay you on the 1st of each month, free, into your Wise US-dollar account.')
    // No sentence about who Wise offers an account to (the owner's choice), here or anywhere.
    expect(text).not.toMatch(/Wise does not offer|live in (Jamaica|the Dominican Republic|The Bahamas)/i)
    expect(text).not.toMatch(/Monday/)
    HOUSE(text)
  })

  test('the payout account notice: last four only, and what to do if it was not them', async () => {
    const props = { firstName: 'Ann', kind: 'changed' as const, last4: '4567', holder: 'Ann Lee', previousLast4: '1111', startsText: 'Sunday, November 29', pageUrl: 'https://mapltoursbahamas.com/referrals', supportEmail: 'contact@mapltoursbahamas.com' }
    const text = await render(createElement(ReferralPayoutAccount, props), { plainText: true })
    expect(text).toContain('ending 4567')
    expect(text).toContain('The account ending 1111 is no longer used')
    expect(text).toMatch(/If you did not make this change, reply to this email right away/)
    expect(text).toContain('from Sunday, November 29')
    expect(text).not.toMatch(/\d{5,}/) // no account or routing number
    HOUSE(text)
    const added = await render(createElement(ReferralPayoutAccount, { ...props, kind: 'added', previousLast4: null }), { plainText: true })
    expect(added).toMatch(/your payout account is set/i) // headings are capitals in the plain-text part
    expect(added).toContain('We pay what you have earned on the 1st of each month.')
    expect(`${text} ${added}`).not.toMatch(/every Monday/)
    HOUSE(added)
  })

  test('the payout notice: what went, where, and for which trips; no guest', async () => {
    const text = await render(createElement(ReferralPaid, {
      // Made-up but consistent figures: a round trip to Paradise Island for two ($120) less 5% is
      // $114.00, and 3% of that is $3.42; the Nassau Tour with Flamingos & Fish Fry ($299) less 5% is
      // $284.05, and 3% of that is $8.52; together $11.94.
      firstName: 'Ann', amount: 'US$11.94', last4: '4567', pageUrl: 'https://mapltoursbahamas.com/referrals', supportEmail: 'contact@mapltoursbahamas.com',
      lines: [
        { what: 'Airport ride, round trip', days: 'Nov 25 to Nov 29', code: 'SUNNY5', guestPaid: 'US$114.00', commission: 'US$3.42' },
        { what: 'Nassau Tour with Flamingos & Fish Fry', days: 'Dec 2', code: 'SUNNY5', guestPaid: 'US$284.05', commission: 'US$8.52' },
      ],
    }), { plainText: true })
    expect(text).toMatch(/we sent you US\$11\.94/i)
    expect(text).toContain('2 trips')
    expect(text).toContain('ending 4567')
    expect(text).toContain('US$3.42')
    expect(text).toContain('US$8.52')
    expect(text).toContain('Total sent')
    HOUSE(text)
  })
})
