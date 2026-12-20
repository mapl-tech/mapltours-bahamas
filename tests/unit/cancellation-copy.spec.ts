import { describe, test, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  CANCELLATION_SUMMARY,
  CANCELLATION_WINDOW_HOURS,
  ADMIN_CHARGE_RATE,
  ADMIN_CHARGE_PERCENT,
} from '../../lib/refund-pricing'

/**
 * One promise, one source.
 *
 * The window and the admin charge were stated in four hand-typed sentences:
 * under each of the two pay buttons, under the Stripe panel, and at the top of
 * the policy dialog those lines open. Three of them could keep saying 48 hours
 * and 20% after the rule moved, and the guest would be reading a promise the
 * refund code no longer keeps.
 */
describe('the cancellation promise', () => {
  test('states the window the refund gate actually enforces', () => {
    expect(CANCELLATION_SUMMARY.short).toContain(`${CANCELLATION_WINDOW_HOURS} hrs`)
    expect(CANCELLATION_SUMMARY.lead).toContain(`${CANCELLATION_WINDOW_HOURS} hours`)
  })

  test('states the charge the refund quote actually retains', () => {
    const pct = `${Math.round(ADMIN_CHARGE_RATE * 100)}%`
    expect(CANCELLATION_SUMMARY.short).toContain(pct)
    expect(CANCELLATION_SUMMARY.detail).toContain(pct)
  })

  test('says a started trip is no longer refundable, matching quoteRefund', () => {
    expect(CANCELLATION_SUMMARY.detail).toMatch(/non-refundable/i)
    expect(CANCELLATION_SUMMARY.detail).toMatch(/has begun/i)
  })

  test('never calls a cancellation free while it keeps a charge', () => {
    // The dialog's headline said "Free to cancel" and the line under it kept 20%.
    if (ADMIN_CHARGE_RATE > 0) {
      for (const line of Object.values(CANCELLATION_SUMMARY)) expect(line).not.toMatch(/\bfree\b/i)
    }
    expect(CANCELLATION_SUMMARY.lead).toContain(`refund ${Math.round((1 - ADMIN_CHARGE_RATE) * 100)}% of what you paid`)
  })

  test('carries no em dash, per the standing copy rule', () => {
    for (const line of Object.values(CANCELLATION_SUMMARY)) {
      expect(line).not.toContain('—')
    }
  })
})

/**
 * Nowhere types the charge.
 *
 * The sentences that state it stand in the Terms, the policy dialog, both
 * FAQs, llms.txt, the confirmation pages and four emails. Typed, they would go
 * on promising the old charge the day the owner moves it. Every one reads
 * ADMIN_CHARGE_PERCENT; a typed percentage beside the charge fails here.
 */
describe('the charge is never typed', () => {
  const ROOT = join(__dirname, '..', '..')
  const DIRS = ['app', 'lib', 'components', 'emails']
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(ts|tsx|mts)$/.test(name)) files.push(path)
    }
  }
  for (const d of DIRS) walk(join(ROOT, d))

  // A number with a percent sign next to the charge's own words, in either order.
  const TYPED = [
    /\d+\s?%\s+(admin|administration)\b/i,
    /administration charge equivalent to \d/i,
    /administration charge \(\d+\s?%\)/i,
    /less an? \d+\s?%/i,
  ]

  test('the source files were found', () => {
    expect(files.length).toBeGreaterThan(300)
  })

  test('no page, email, FAQ or agent answer types the percentage', () => {
    const found: string[] = []
    for (const file of files) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (TYPED.some((re) => re.test(line))) found.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim().slice(0, 120)}`)
      })
    }
    expect(found).toEqual([])
  })

  test('the rule names the charge the way the pages print it', () => {
    expect(ADMIN_CHARGE_PERCENT).toBe(`${Math.round(ADMIN_CHARGE_RATE * 100)}%`)
  })
})
