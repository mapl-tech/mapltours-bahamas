import { describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {}, back: () => {} }),
  usePathname: () => '/transfers',
  useSearchParams: () => new URLSearchParams(),
}))

import TransfersView from '../../components/transfers/TransfersView'
import { INCLUDED_PASSENGERS } from '../../lib/airport-transfers'

/**
 * The transfer quote's passenger stepper (components/transfers/TransfersView). It opens on the two guests a fare covers,
 * which is the price every page leads with. At its ends (1 and 7) a button says it is unavailable with aria-disabled,
 * not disabled: a focused button that becomes disabled drops the keyboard focus to the page (measured in Chrome and
 * WebKit on a sister site), and this one keeps it.
 */

const src = readFileSync(join(process.cwd(), 'components/transfers/TransfersView.tsx'), 'utf8')

describe('the passenger stepper at its ends', () => {
  test('it opens on the two guests a fare covers, with both buttons working; neither is ever disabled', () => {
    // The render warns about styled-jsx's attributes (no Next transform here); nothing it says matters to this test.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const html = renderToStaticMarkup(<TransfersView />)
    quiet.mockRestore()
    const row = html.slice(html.indexOf('class="xfer-pax-row"'), html.indexOf('class="xfer-pax-note"'))
    const remove = row.match(/<button[^>]*aria-label="Remove passenger"[^>]*>/)?.[0] ?? ''
    const add = row.match(/<button[^>]*aria-label="Add passenger"[^>]*>/)?.[0] ?? ''
    expect(INCLUDED_PASSENGERS).toBe(2)
    expect(row.replace(/<[^>]+>/g, ' ')).toMatch(/\b2\b/)
    expect(remove).not.toBe('')
    expect(add).not.toBe('')
    expect(`${remove}${add}`).not.toContain('aria-disabled')
    expect(`${remove}${add}`).not.toMatch(/\sdisabled(=|\s|>)/)
  })

  test('Remove says so at one and Add at the most a ride seats, and an unavailable button looks it without dimming its focus ring', () => {
    expect(src).toContain('useState<number>(INCLUDED_PASSENGERS)')
    expect(src).toContain('aria-disabled={passengers <= 1 || undefined}')
    expect(src).toContain('aria-disabled={passengers >= MAX_TRANSFER_PASSENGERS || undefined}')
    // The presses stay clamped, so an unavailable button does nothing.
    expect(src).toContain('onClick={() => setPassengers((p) => Math.max(1, p - 1))}')
    expect(src).toContain('onClick={() => setPassengers((p) => Math.min(MAX_TRANSFER_PASSENGERS, p + 1))}')
    expect(src).toContain(".xfer-pax-row .btn-outline[aria-disabled='true'] { color: rgba(23, 22, 20, 0.35); border-color: var(--border); cursor: not-allowed; }")
    expect(src).toContain(".xfer-pax-row .btn-outline[aria-disabled='true']:hover { background: transparent; }")
    expect(src).not.toMatch(/\.xfer-pax-row[^{]*aria-disabled[^{]*\{[^}]*opacity/)
  })
})
