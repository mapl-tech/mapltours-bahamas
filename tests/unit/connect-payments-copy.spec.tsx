import { describe, test, expect, vi, afterEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

// The site footer is irrelevant to what the connector page promises.
vi.mock('@/components/Footer', () => ({ default: () => null }))

import ConnectPage from '../../app/connect/page'
import { GET } from '../../app/llms.txt/route'

/**
 * /connect and llms.txt are built static and tell travelers and directory
 * reviewers what the connector does. book_and_pay_transfer is listed only when
 * agentPaymentsEnabled() is true, so both pages read the same switch: with it
 * off they must never mention paying in the chat, and with it on they must
 * stop saying the connector never charges or never learns who you are.
 */

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&rsquo;|’/g, "'")
    .replace(/\s+/g, ' ')

function connect(on: boolean) {
  vi.stubEnv('AGENT_PAYMENTS_ENABLED', on ? '1' : '')
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x')
  return text(renderToStaticMarkup(<ConnectPage />))
}

async function llms(on: boolean) {
  vi.stubEnv('AGENT_PAYMENTS_ENABLED', on ? '1' : '')
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x')
  return GET().text()
}

afterEach(() => vi.unstubAllEnvs())

describe('/connect follows the payments switch', () => {
  test('off: link-only promises, no payment tool', () => {
    const page = connect(false)
    expect(page).toContain('It books and charges nothing on its own')
    expect(page).toContain('Your name, email and phone do not pass through the connector')
    expect(page).toContain('Every tool is read-only')
    expect(page).not.toContain('book_and_pay_transfer')
    expect(page).not.toMatch(/pay for you|payment token/i)
  })

  test('on: names the tool, says what it sends, and drops every claim it would break', () => {
    const page = connect(true)
    expect(page).toContain('book_and_pay_transfer')
    expect(page).toContain('Not listed at the Claude and ChatGPT addresses')
    expect(page).toContain('only after you approve the exact price')
    expect(page).toContain('sends us your name, email and phone')
    expect(page).toContain('Your card number never reaches us')
    for (const broken of [
      'It books and charges nothing on its own',
      'do not pass through the connector',
      'The connector does not know who you are',
      'Every tool is read-only',
    ]) expect(page).not.toContain(broken)
  })

  test('the switch needs a Stripe key too, like the server', () => {
    vi.stubEnv('AGENT_PAYMENTS_ENABLED', '1')
    vi.stubEnv('STRIPE_SECRET_KEY', '')
    expect(text(renderToStaticMarkup(<ConnectPage />))).not.toContain('book_and_pay_transfer')
  })

  test.each([false, true])('payments %s: no em dash in the copy', (on) => {
    expect(connect(on)).not.toContain('—')
  })
})

describe('llms.txt follows the payments switch', () => {
  test('off: no payment tool', async () => {
    expect(await llms(false)).not.toContain('book_and_pay_transfer')
  })
  test('on: the tool, rides only, and the addresses that never list it', async () => {
    const body = await llms(true)
    expect(body).toContain('book_and_pay_transfer, books and pays for an airport ride')
    expect(body).toContain('not listed at the ?via=claude and ?via=chatgpt addresses')
    expect(body).toContain('Tours are always paid on the checkout page')
  })
})

describe('/connect works its example from the rate card', () => {
  test('the chat prices a resort travelers know, at the fare checkout charges, with the drive from the card', async () => {
    const { buildQuote, getDestination } = await import('../../lib/airport-transfers')
    const page = connect(false)
    const row = getDestination('atlantis-the-coral')!
    const quote = buildQuote(row.id, 'round_trip', 4)!
    expect(page).toContain(`How much is a private ride from Nassau airport to ${row.name} and back, for four of us?`)
    expect(page).toContain(`The round trip is US$${quote.priceUsd} all in, for the four of you`)
    // The drive as the card states it ("25–45 min from NAS"), in words.
    const [lo, hi] = quote.zoneDuration.match(/\d+/g)!
    expect(page).toContain(`the drive takes about ${lo} to ${hi} minutes each way`)
    expect(page).toContain(`Price a private ride from Nassau airport to ${row.name} for two.`)
  })

  test('what a fare covers, what each extra guest adds and every way to pay, in the words the connector and llms.txt use', async () => {
    const { PAYMENT_METHODS } = await import('../../lib/payment-methods')
    const { extraGuestWords } = await import('../../lib/airport-transfers')
    for (const on of [false, true]) {
      const page = connect(on)
      // Each trip's own figure: a round trip adds two rides' worth, not the one-way range "each way".
      expect(page).toContain(`The fare covers 1 or 2 guests, and each extra guest, up to 7 in all, adds ${extraGuestWords('one_way')} one way or ${extraGuestWords('round_trip')} to a round trip.`)
      expect(page).not.toMatch(/priced per person|party price|\bsav(?:e|es|ing)\b|% off/)
      expect(page).toContain(`pay there, ${PAYMENT_METHODS}`)
      expect(page).toContain('mapltoursbahamas.com/llms-full.txt')
    }
  })

  test('the page is this brand and this place: nothing of a sister site, no guide, nothing unconfirmed', () => {
    for (const on of [false, true]) {
      const page = connect(on)
      expect(page).toContain('MAPL Tours Bahamas')
      expect(page).not.toMatch(/Jamaica|Dominican|mapltoursdr|Puerto Plata|Punta Cana|\b(?:MBJ|POP|STI|SDQ|PUJ)\b/)
      expect(page).not.toMatch(/air[- ]condition|wi-?fi|\b(?:your|our|a) guides?\b/i)
    }
  })
})
