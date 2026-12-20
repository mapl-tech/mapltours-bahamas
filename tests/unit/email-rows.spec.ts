import { describe, expect, test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@react-email/render'
import BookingCancelled from '../../emails/BookingCancelled'
import GiftCardReceipt from '../../emails/GiftCardReceipt'

/**
 * A label and its amount stand at the two ends of a line. `display: flex` on a table pulls both of its cells to the
 * left ("Amount paid$108.00", "Value$150.00"), so rows are table rows (emails/_Layout tableRow, totalTableRow).
 */
const DIR = join(process.cwd(), 'emails')
const templates = readdirSync(DIR).filter((f) => f.endsWith('.tsx'))

describe('label and amount rows', () => {
  test('no email lays anything out with flex: a table ignores its sides, and Outlook ignores it everywhere', () => {
    for (const f of templates) {
      const src = readFileSync(join(DIR, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      expect(src, f).not.toMatch(/display:\s*['"]?(inline-)?flex/)
    }
  })

  test('a value keeps its distance from its label', () => {
    for (const f of templates) {
      const src = readFileSync(join(DIR, f), 'utf8')
      expect(src.match(/<Column align="right"(?! style=)/), f).toBeNull()
    }
  })

  test('a card inside an email keeps its border and corners on a phone: only the sheet wears the rule that drops them', () => {
    for (const f of templates.filter((x) => x !== '_Layout.tsx')) {
      const src = readFileSync(join(DIR, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
      expect(src, f).not.toMatch(/className="[^"]*\bmapl-card\b/)
    }
  })

  test('the refund receipt, as sent', async () => {
    const html = await render(BookingCancelled({
      bookingRef: 'MAPL-1A2B3C4D', firstName: 'Ana', totalPaid: 108, refundAmount: 97.2, adminCharge: 10.8, currency: 'USD', items: [],
    }))
    expect(html).not.toContain('display:flex')
    // The amount's own cell, aligned to the right edge.
    expect(html).toMatch(/<td[^>]*align="right"[^>]*>\s*<p[^>]*>\$108\.00<\/p>/)
  })

  test('an address longer than a phone is wide breaks instead of widening the email', async () => {
    const html = await render(GiftCardReceipt({ code: 'MAPL-7K4Q-P2XR', amount: 50, currency: 'USD', recipientEmail: 'a.very.long.address.indeed@example.com' }))
    // Both places it is printed: the sentence and the receipt's "Sent to" line.
    for (const tag of ['strong', 'p']) expect(html).toMatch(new RegExp(`<${tag}[^>]*word-break:break-word[^>]*>a\\.very\\.long`))
  })
})
