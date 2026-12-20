import { describe, test, expect } from 'vitest'
import { earningGroup, setupState, shareMessage, SETUP_STEPS } from '@/lib/referrals/share'
import { referralTerms } from '@/lib/referrals/terms'
import { REFERRAL_DISCOUNT_PERCENT, type EarningStatus } from '@/lib/referrals/rules'

/**
 * The referral page's own rules (components/referrals/ReferralApp): the words a
 * partner shares, which group a booking sits in, and how far set-up has come.
 */

describe('the shared words', () => {
  const m = shareMessage('VILLA5', REFERRAL_DISCOUNT_PERCENT)

  test('say what guests save, the code, and where to book', () => {
    expect(m).toBe('Save 5% on MAPL Tours Bahamas airport rides and tours with my code VILLA5 at mapltoursbahamas.com. I earn a commission when you book with my code.')
  })

  test('carry the disclosure the terms ask for, in the terms’ own words', () => {
    const sharing = referralTerms(3).find((s) => s.title === 'Sharing your codes')!.body
    expect(sharing).toContain('"I earn a commission when you book with my code"')
    expect(m.endsWith('I earn a commission when you book with my code.')).toBe(true)
  })

  test('keep the house rules', () => {
    expect(m).not.toMatch(/[–—]/)
    expect(m).not.toMatch(/MAPL Tours(?! Bahamas)/)
  })
})

describe('where a booking’s money is', () => {
  const all: EarningStatus[] = ['upcoming', 'ready', 'sending', 'paid', 'held', 'cancelled', 'void', 'check']

  test('every status has a group, and the coming ones are exactly the "Not paid yet" figure’s', () => {
    const groups = Object.fromEntries(all.map((s) => [s, earningGroup(s)]))
    expect(groups).toEqual({ upcoming: 'coming', ready: 'coming', sending: 'coming', paid: 'paid', held: 'coming', cancelled: 'none', void: 'none', check: 'coming' })
    // lib/referrals/ledger WAITING: the statuses summed into totals.waitingCents.
    expect(all.filter((s) => earningGroup(s) === 'coming').sort()).toEqual(['check', 'held', 'ready', 'sending', 'upcoming'])
  })
})

describe('set-up', () => {
  test('four steps, signing in and the terms already done on this page', () => {
    expect(SETUP_STEPS).toEqual(['Sign in', 'Agree to the terms', 'Create a code', 'Add your Wise account'])
  })

  test('the code comes first, then the Wise account, then nothing', () => {
    expect(setupState({ liveCodes: 0, hasAccount: false })).toEqual({ done: [true, true, false, false], next: 'code' })
    expect(setupState({ liveCodes: 0, hasAccount: true })).toEqual({ done: [true, true, false, true], next: 'code' })
    expect(setupState({ liveCodes: 1, hasAccount: false })).toEqual({ done: [true, true, true, false], next: 'account' })
    expect(setupState({ liveCodes: 3, hasAccount: true })).toEqual({ done: [true, true, true, true], next: null })
  })
})
