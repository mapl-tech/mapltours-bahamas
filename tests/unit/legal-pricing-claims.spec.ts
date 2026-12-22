import { describe, test, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { experiences } from '../../lib/experiences'
import { INCLUDED_WORDS } from '../../lib/airport-transfers'

/**
 * Claims about notice and price that a guest reads on the way to paying.
 *
 * Both kinds of claim drift every time a rule changes: a notice period moved
 * from 24 hours to 12 and the checkout's own Terms dialog kept saying 24, and
 * pages went on saying one price per vehicle after the prices had changed. So
 * they are checked here against the cards and the rules themselves.
 *
 * The Terms, the Privacy policy and the checkout's LegalModal are the owner's
 * words, changed only on the owner's say: where one of them fails here, it is
 * the owner's to settle, not a line to loosen.
 */
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')

describe('the checkout Terms dialog', () => {
  const src = read('components/checkout/LegalModal.tsx')

  test('states the notice period from the booking rule, not a typed number', () => {
    expect(src).toContain('Bookings close {MIN_LEAD_TIME_HOURS} hours')
    expect(src).not.toMatch(/Bookings close \d+ hours/)
  })
})

describe('tour pricing claims', () => {
  const perGuest = experiences.filter((e) => e.pricing.mode === 'per_person').length

  test('every tour is one price for the party, which is what the pages say, and each guest past it adds to it, which the home page says too', () => {
    // The day a tour is priced per guest, or a party stops paying more past the price's own, these words are wrong.
    expect(perGuest).toBe(0)
    for (const e of experiences) expect(e.pricing.extraPerPerson, e.title).toBeGreaterThan(0)
    expect(read('app/about/page.tsx')).toContain('a tour has one price for your group')
    expect(read('components/FeedView.tsx')).toContain('a tour one price for your whole group. A bigger party adds a little for each guest')
  })

  test.each([
    'components/checkout/LegalModal.tsx',
    'app/about/page.tsx',
    'components/FeedView.tsx',
  ])('%s does not say tours are one price per vehicle, or that the party never changes the price', (file) => {
    const src = read(file)
    expect(src).not.toMatch(/one price per vehicle for your party for tours/i)
    expect(src).not.toMatch(/most tours (are )?one price/i)
    expect(src).not.toMatch(/per vehicle for your party, not per person/i)
  })
})

/**
 * A ride's fare covers 1 or 2 guests and each extra one adds to it, up to 7
 * (lib/airport-transfers INCLUDED_WORDS, extraPerPerson). "One price per
 * vehicle", "for 1 to 4" and "per person from 5" are the sister sites' rule,
 * and here a party of three that read one of them would meet a dearer fare at
 * checkout.
 */
describe('ride pricing claims', () => {
  const PAGES = ['components/checkout/LegalModal.tsx', 'app/terms/page.tsx', 'app/about/page.tsx', 'components/FeedView.tsx', 'components/GiftCardsView.tsx', 'app/press/page.tsx', 'app/safety/page.tsx']

  test.each(PAGES)('%s never says a ride is one price for the vehicle, or for a party the fare does not cover', (file) => {
    expect(INCLUDED_WORDS).toBe('1 or 2 guests')
    const src = read(file)
    expect(src).not.toMatch(/one price (per|for the whole) vehicle|(?:whole|per) vehicle|flat (?:price|fare) for up to/i)
    expect(src).not.toMatch(/\b1 to 4\b|\bup to (?:4|four) (?:people|guests|passengers)\b/i)
  })

  test('where a page says a ride has one fare, it says for how many, from the card', () => {
    for (const file of PAGES) {
      for (const m of Array.from(read(file).matchAll(/airport rides? has one fare([^.;]*)/gi))) expect(m[1], file).toMatch(/^ for (\$?\{INCLUDED_WORDS\}|\{guests\})/)
    }
    // The home page's sentence is translated whole, so the party is a placeholder there, filled from the card.
    expect(read('components/FeedView.tsx')).toContain(".replace('{guests}', t(INCLUDED_WORDS))")
    expect(read('app/about/page.tsx')).toMatch(/airport ride has one fare for \$\{INCLUDED_WORDS\}/)
    // The Terms a guest accepts at checkout say the same, and what a bigger party pays.
    expect(read('components/checkout/LegalModal.tsx')).toContain('An airport ride has one fare for {INCLUDED_WORDS}, and each guest after adds to it, up to {MAX_TRANSFER_PASSENGERS}; each tour has one price for the party its listing names, and each guest after adds to it.')
  })
})

/**
 * Tours priced by where we pick the guest up: none, because Nassau is one
 * pickup region. The Terms page and the checkout's own Terms dialog hold two
 * copies of the same sentence, and one was once changed without the other.
 */
describe('how many tours are priced by pickup area', () => {
  /** Tours whose price depends on the pickup: more than one area to be priced from. */
  const byArea = experiences.filter((e) => Object.keys(e.pricing.zoneRates ?? {}).length > 1).length

  test('none is, so neither the Terms page nor the checkout dialog says one is', () => {
    expect(byArea).toBe(0)
    for (const f of ['app/terms/page.tsx', 'components/checkout/LegalModal.tsx']) expect(read(f), f).not.toMatch(/by where we pick you up|per guest, and some/i)
    expect(read('app/terms/page.tsx')).toContain('Checkout shows the price for your party before you pay; a pickup outside the areas a tour lists is quoted on request.')
  })

  test('the company, the law and the courts are still the owner\'s to settle: nine mentions of Jamaica, and no other sister', () => {
    // GO-LIVE.md, "Legal". When the owner settles them, this count changes with the words.
    const count = (f: string) => (read(f).match(/Jamaica/g) ?? []).length
    expect({ terms: count('app/terms/page.tsx'), privacy: count('app/privacy/page.tsx'), dialog: count('components/checkout/LegalModal.tsx') }).toEqual({ terms: 3, privacy: 1, dialog: 5 })
    for (const f of ['app/terms/page.tsx', 'app/privacy/page.tsx', 'components/checkout/LegalModal.tsx']) expect(read(f), f).not.toMatch(/Dominican|mapltoursdr|Jamaican/)
  })
})

/**
 * The Activity Waiver a guest ticks at checkout names the kinds of activity
 * we sell, and more. A new kind of tour fails here until its activity is in
 * the waiver; the waiver is legal text, changed only on the owner's word.
 */
describe('the Activity Waiver names what we sell', () => {
  const modal = read('components/checkout/LegalModal.tsx')
  const sentence = (modal.match(/inherent risks, including but not limited to: ([^.]*)\./) ?? [])[1] ?? ''
  /**
   * Every single tour in the catalogue, by id, and the words in the waiver
   * that cover each activity of its day.
   *
   * The two city tours are sightseeing, "participation in cultural
   * activities": the flamingos at Ardastra Gardens are watched, not handled
   * (the waiver names no contact with animals, so a tour that offered it would
   * need the waiver first). A driver for half a day takes guests to beaches,
   * to swim, and to the same sights.
   */
  const COVERED_BY: Record<number, RegExp[]> = {
    201: [/participation in cultural activities/],
    202: [/participation in cultural activities/],
    203: [/swimming in natural bodies of water/, /participation in cultural activities/],
    // A ride to a dolphin program in the water (Blue Lagoon Island or Dolphin Cay). The program is the attraction's
    // own, booked with it under its own waiver; whether ours must name contact with animals is for the lawyer (GO-LIVE).
    204: [/swimming in natural bodies of water/],
  }

  test('no tour offers contact with animals, which the waiver does not name', () => {
    for (const e of experiences) {
      const words = [e.title, e.description, e.about ?? '', ...(e.highlights ?? []), ...(e.additionalInfo ?? [])].join(' ')
      expect(words, e.title).not.toMatch(/\b(hold|feed|pet|touch|handle|cuddle|swim with)\b[^.]{0,40}\b(flamingos?|parrots?|birds?|animals?|pigs?|sharks?|dolphins?|iguanas?|stingrays?)\b/i)
    }
    expect(sentence).not.toMatch(/animal/i)
  })

  test('the sentence is found and still says the list is not the whole of it', () => {
    expect(sentence.length).toBeGreaterThan(100)
    expect(modal).toContain('inherent risks, including but not limited to:')
  })

  test.each(experiences.filter((e) => e.kind === 'single'))('tour $id sold on its own ($title) is covered by words in the waiver', (e) => {
    const words = COVERED_BY[e.id]
    expect(words, `${e.title} (tour ${e.id}) is not mapped to an activity the waiver names: add it to the waiver and to this list`).toBeDefined()
    for (const w of words) expect(sentence, `${e.title}`).toMatch(w)
  })

  test('a package is made of those tours, so it is covered by theirs', () => {
    for (const p of experiences.filter((e) => e.kind === 'package')) for (const id of p.includes ?? []) expect(COVERED_BY[id], `${p.title} includes tour ${id}`).toBeDefined()
  })

  test('nothing it named before was dropped', () => {
    for (const kept of ['cliff diving', 'waterfall climbing', 'bamboo rafting', 'snorkeling', 'hiking through mountainous terrain', 'swimming in natural bodies of water', 'participation in cultural activities']) expect(sentence).toContain(kept)
  })
})
