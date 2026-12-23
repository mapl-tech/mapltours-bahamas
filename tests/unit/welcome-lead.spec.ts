import { describe, test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import type { CouponRow } from '@/lib/coupons'
import { FEATURES, WELCOME_CODE, WELCOME_PERCENT } from '@/lib/region'
import { POPUP_CODE, POPUP_PERCENT } from '@/lib/coupon-popup'
import { TIPS_SIGNUP_OPEN } from '@/lib/trip-tips'
import {
  PROBLEM_WORDS,
  leadProperties,
  missingProperties,
  utmFromPage,
  welcomeAlertName,
  welcomeCodeProblem,
  welcomeEmailName,
  type WelcomeCodeProblem,
} from '@/lib/welcome-lead'

/** BAHAMAS5 as it was made on Dec 23 2026. */
const LIVE: CouponRow = {
  id: '61f9ff47-6786-4d99-80b3-82e6858b3ea1', code: 'BAHAMAS5', kind: 'percent', value: 5, applies_to: 'both', email: null,
  max_uses: null, uses: 0, uses_per_email: 1, min_total: null, starts_at: '2026-12-23T16:01:57Z', expires_at: null, status: 'active',
}
const NOW = Date.parse('2026-12-23T18:00:00Z')

describe('the welcome popup is on, with its words and its code agreeing', () => {
  test('the popup is on, the trip-tips box is not offered, and the popup shows the box only behind that switch', () => {
    expect(FEATURES.couponPopup).toBe(true)
    expect(TIPS_SIGNUP_OPEN).toBe(false)
    const popup = readFileSync('components/CouponPopup.tsx', 'utf8')
    expect(popup).toContain('{TIPS_SIGNUP_OPEN && (')
    expect(popup).toContain('optIn: TIPS_SIGNUP_OPEN && optIn')
  })

  test('the popup, its email and its checks name one code and one percent', () => {
    expect(POPUP_CODE).toBe(WELCOME_CODE)
    expect(POPUP_PERCENT).toBe(WELCOME_PERCENT)
    expect([WELCOME_CODE, WELCOME_PERCENT]).toEqual(['BAHAMAS5', 5])
  })
})

describe('welcomeCodeProblem: the coupon is still what the popup says, or the reason it is not', () => {
  test('BAHAMAS5 as it was made is exactly the popup\'s offer', () => {
    expect(welcomeCodeProblem(LIVE, NOW)).toBeNull()
    // More generous than "once per email" is no broken promise.
    expect(welcomeCodeProblem({ ...LIVE, uses_per_email: null }, NOW)).toBeNull()
    expect(welcomeCodeProblem({ ...LIVE, value: '5.00' }, NOW)).toBeNull()
    expect(welcomeCodeProblem({ ...LIVE, min_total: '0.00' }, NOW)).toBeNull()
  })

  test('each change the Coupons page can make that the popup\'s words do not allow', () => {
    const cases: Array<[Partial<CouponRow> | null, WelcomeCodeProblem]> = [
      [null, 'missing'],
      [{ code: 'OTHER5' }, 'missing'],
      [{ status: 'paused' }, 'not_active'],
      [{ status: 'void' }, 'not_active'],
      [{ starts_at: '2026-12-24T00:00:00Z' }, 'not_started'],
      [{ expires_at: '2030-01-01T00:00:00Z' }, 'has_end_date'],
      [{ max_uses: 10, uses: 10 }, 'used_up'],
      [{ value: 10 }, 'other_offer'],
      [{ kind: 'fixed' }, 'other_offer'],
      [{ applies_to: 'tour' }, 'not_rides_and_tours'],
      [{ applies_to: 'transfer' }, 'not_rides_and_tours'],
      [{ email: 'someone@mailbox.org' }, 'one_address'],
      [{ min_total: 50 }, 'minimum'],
    ]
    for (const [change, problem] of cases) {
      expect(welcomeCodeProblem(change ? { ...LIVE, ...change } : null, NOW), JSON.stringify(change)).toBe(problem)
    }
    expect(welcomeCodeProblem({ ...LIVE, max_uses: 10, uses: 9 }, NOW)).toBeNull()
  })

  test('every problem is told to the office in plain words, with no dash for a pause', () => {
    for (const words of Object.values(PROBLEM_WORDS)) {
      expect(words).toContain('BAHAMAS5')
      expect(words).not.toMatch(/[–—]/)
    }
  })
})

describe('one email a day per address, by Nassau\'s calendar', () => {
  test('the same address however typed is one name a day, and the address is never in it', () => {
    const a = welcomeEmailName('guest@mailbox.org', NOW)
    expect(welcomeEmailName('  Guest@Mailbox.ORG ', NOW)).toBe(a)
    expect(welcomeEmailName('other@mailbox.org', NOW)).not.toBe(a)
    expect(a).toMatch(/^welcome-code\/[0-9a-f]{24}\/2026-12-23$/)
    expect(a).not.toContain('guest')
    expect(a.length).toBeLessThanOrEqual(200)
  })

  test('the day turns at midnight in Nassau, not in London', () => {
    // 04:30 UTC on Dec 24 is 11:30 PM on Dec 23 in Nassau (UTC-5 in winter); 05:30 UTC is Dec 24 there.
    expect(welcomeEmailName('guest@mailbox.org', Date.parse('2026-12-24T04:30:00Z'))).toMatch(/\/2026-12-23$/)
    expect(welcomeEmailName('guest@mailbox.org', Date.parse('2026-12-24T05:30:00Z'))).toMatch(/\/2026-12-24$/)
    // Summer time: UTC-4.
    expect(welcomeEmailName('guest@mailbox.org', Date.parse('2027-07-01T03:30:00Z'))).toMatch(/\/2027-06-30$/)
    expect(welcomeAlertName(Date.parse('2026-12-24T04:30:00Z'))).toBe('ops/welcome-code-off/2026-12-23')
  })
})

describe('the HubSpot lead', () => {
  test('its capture details, the page\'s utm tags, and the country when known', () => {
    expect(leadProperties({ code: 'BAHAMAS5', capture: 'popup-home', page: 'https://mapltoursbahamas.com/?utm_source=ig&utm_medium=social&utm_campaign=dec&utm_content=reel', atMs: NOW, country: 'GB' })).toEqual({
      mapl_coupon_code: 'BAHAMAS5', mapl_capture: 'popup-home', mapl_landing_page: 'https://mapltoursbahamas.com/?utm_source=ig&utm_medium=social&utm_campaign=dec&utm_content=reel',
      mapl_lead_at: String(NOW), mapl_utm_source: 'ig', mapl_utm_medium: 'social', mapl_utm_campaign: 'dec', mapl_utm_content: 'reel', mapl_country: 'GB',
    })
    expect(leadProperties({ code: 'BAHAMAS5', capture: 'popup-transfers', page: '', atMs: NOW, country: null })).toEqual({
      mapl_coupon_code: 'BAHAMAS5', mapl_capture: 'popup-transfers', mapl_lead_at: String(NOW),
    })
  })

  test('a page that is not a URL has no tags, and a long tag is cut', () => {
    expect(utmFromPage('not a url')).toEqual({})
    expect(utmFromPage(`https://mapltoursbahamas.com/?utm_source=${'x'.repeat(150)}`).mapl_utm_source).toHaveLength(100)
  })

  test('the properties a portal lacks are read from HubSpot\'s refusal, and nothing else is', () => {
    const msg = 'Property values were not valid: [{"isValid":false,"message":"Property \\"mapl_country\\" does not exist","error":"PROPERTY_DOESNT_EXIST","name":"mapl_country"},{"isValid":false,"message":"Property \\"mapl_utm_source\\" does not exist","error":"PROPERTY_DOESNT_EXIST","name":"mapl_utm_source"}]'
    const sent = { mapl_country: 'US', mapl_utm_source: 'ig', mapl_source: 'site popup', mapl_coupon_code: 'BAHAMAS5' }
    expect(missingProperties(msg, sent).sort()).toEqual(['mapl_country', 'mapl_utm_source'])
    expect(missingProperties('Email address guest@ is invalid', sent)).toEqual([])
    expect(missingProperties(undefined, sent)).toEqual([])
  })
})
