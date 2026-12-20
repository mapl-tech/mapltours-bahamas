/**
 * The referral page's own small rules (components/referrals/ReferralApp), kept
 * pure so they are tested: the words a partner shares, which group a booking
 * sits in, how far set-up has come, and the worked example's shape.
 */

import type { EarningStatus } from './rules'
import { BRAND, SITE_HOST } from '@/lib/region'

/**
 * What Copy message and Share send: what guests save, the code, where to book,
 * and that the partner earns from it. The terms ask a partner to say so when
 * they share a code in a post, a story or a video, so the
 * words they are handed already do.
 */
export function shareMessage(code: string, discountPercent: number): string {
  return `Save ${discountPercent}% on ${BRAND} airport rides and tours with my code ${code} at ${SITE_HOST}. I earn a commission when you book with my code.`
}

/**
 * Where a booking's commission is: still coming (the same statuses as the
 * "Not paid yet" figure, lib/referrals/ledger WAITING), paid, or not earned
 * (refunded, or not counted). The groups' sums are the page's own figures.
 */
export type EarningGroup = 'coming' | 'paid' | 'none'
export function earningGroup(s: EarningStatus): EarningGroup {
  switch (s) {
    case 'paid': return 'paid'
    case 'cancelled':
    case 'void': return 'none'
    case 'upcoming':
    case 'ready':
    case 'sending':
    case 'held':
    case 'check': return 'coming'
  }
}

/** The four set-up steps, in order. Signing in is the first, already done when the page shows. */
export const SETUP_STEPS = ['Sign in', 'Agree to the terms', 'Create a code', 'Add your Wise account'] as const

/**
 * How far set-up has come once the terms are agreed: a code that is not
 * retired (a paused one counts, it is one tap from working again; a retired
 * one never works again) and a Wise account. The next step is the code first,
 * then the account, as the steps read.
 */
export function setupState(o: { liveCodes: number; hasAccount: boolean }): { done: [boolean, boolean, boolean, boolean]; next: 'code' | 'account' | null } {
  const code = o.liveCodes > 0
  const done: [boolean, boolean, boolean, boolean] = [true, true, code, o.hasAccount]
  return { done, next: !code ? 'code' : !o.hasAccount ? 'account' : null }
}

/**
 * The worked example on the page: one real fare from today's prices with the
 * code taken off and the partner's commission on what the guest pays
 * (app/referrals/page.tsx works it out). `sentence` says the same in words,
 * and stands alone when the fare cannot be read.
 */
export interface ReferralExample {
  sentence: string
  figures: null | { what: string; priceCents: number; paidCents: number; earnCents: number }
}
