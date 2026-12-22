import { describe, test, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Stepper } from '../../components/checkout/one-page/fields'

/**
 * The ride checkout's count row asks "How many people are riding?": beside a count already filled in, "Same fare for 1
 * or 2" can read as "this does not matter", and a party is booked with the wrong number. The stepper is shared with the
 * tour checkout ("Guests"), so the question is tied to it with `labelledBy`: the group's accessible name is then the
 * words on screen, and nothing changes where it is not used.
 */
describe('Stepper accessible names', () => {
  const noop = () => {}

  test('without labelledBy the group is named by its label, as before (the tour checkout)', () => {
    const html = renderToStaticMarkup(<Stepper value={2} min={1} max={12} onChange={noop} label="Guests" />)
    expect(html).toContain('role="group"')
    expect(html).toContain('aria-label="Guests"')
    expect(html).not.toContain('aria-labelledby')
    expect(html).toContain('aria-label="Fewer guests"')
    expect(html).toContain('aria-label="More guests"')
  })

  test('with labelledBy the group takes the visible question and keeps no second name', () => {
    const html = renderToStaticMarkup(<Stepper value={1} min={1} max={7} onChange={noop} label="Passengers" labelledBy="opc-pax-label" />)
    expect(html).toContain('aria-labelledby="opc-pax-label"')
    expect(html).not.toMatch(/role="group"[^>]*aria-label="Passengers"/)
    expect(html).not.toMatch(/aria-label="Passengers"/)
    // The buttons still say what they change.
    expect(html).toContain('aria-label="Fewer passengers"')
    expect(html).toContain('aria-label="More passengers"')
  })

  test('the ride checkout asks the question, and says what each extra person adds only once there is one', async () => {
    const fs = await import('node:fs')
    const src = fs.readFileSync(new URL('../../components/transfers/one-page/OnePageTransfersCheckout.tsx', import.meta.url), 'utf8')
    expect(src).toContain('How many people are riding?')
    expect(src).toContain('labelledBy="opc-pax-label"')
    expect(src).toContain('id="opc-pax-label"')
    // On the page, that is: a comment says why the line went.
    expect(src).not.toMatch(/[`>]Same fare for/)
    // The count changes the price from the first person the fare does not cover, so the line that says so starts there.
    expect(src).toMatch(/\{item\.passengers > INCLUDED_PASSENGERS && <span [^>]*>\{`Each person after \$\{INCLUDED_PASSENGERS\} adds \$\{extraGuestWords\(tripType\)\}`\}<\/span>\}/)
  })
})
