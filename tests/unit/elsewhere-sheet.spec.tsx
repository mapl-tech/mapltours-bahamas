import { afterEach, describe, expect, test, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('../../lib/supabase/client', () => ({ createClient: () => ({ auth: {} }) }))
import StayLine from '../../components/StayLine'
import { experiences, isZonePriced, zoneSells } from '../../lib/experiences'
import { PICKUP_COVERED, pickupCovered, useElsewhereAsk } from '../../lib/stay-area'
import { zoneFromPlaceText } from '../../lib/tour-zone-of'
import { PICKUP_PLACES } from '../../components/checkout/one-page/pickup-places'
import { ZONES } from '../../lib/airport-transfers'
import { useI18nStore, languages } from '../../lib/i18n'
import { isTourPaused } from '../../lib/tour-pause'

/**
 * "Staying elsewhere?" under a tour's price. A computer with no mail app does nothing with a mail link, so it opens a
 * sheet on the page: every place the price already covers, then a price by email from anywhere else, another island
 * most of all (components/ElsewhereSheet, /api/contact).
 */
const nassau = experiences.find((e) => e.id === 201)!
const read = (p: string) => readFileSync(p, 'utf8')
const sheet = read('components/ElsewhereSheet.tsx')

afterEach(() => { useElsewhereAsk.getState().close() })

describe('the line under a tour\'s price', () => {
  test('is a button that opens the sheet, for every tour on sale', () => {
    for (const e of experiences.filter((x) => isZonePriced(x.pricing) && !isTourPaused(x.id))) {
      const html = renderToStaticMarkup(<StayLine exp={e} tone="dark" />)
      expect(html, e.title).toMatch(/<button type="button" class="stay-line-btn" aria-haspopup="dialog">Staying elsewhere\?<\/button>/)
      expect(html, e.title).not.toContain('mailto:')
    }
    const src = read('components/StayLine.tsx')
    expect(src).toContain('onClick={(e) => { e.stopPropagation(); elsewhere(exp) }}')
    expect(read('components/LayoutShell.tsx')).toContain('{!hideTools && <ElsewhereSheet />}')
  })

  test('the sheet knows which tour it was opened from', () => {
    useElsewhereAsk.getState().open(nassau)
    expect(useElsewhereAsk.getState().exp).toBe(nassau)
    useElsewhereAsk.getState().close()
    expect(useElsewhereAsk.getState().exp).toBeNull()
  })
})

describe('no mail link hides its address', () => {
  // A mail link does nothing on a computer with no mail app. With its address on the page the guest can still write.
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []))
  const LINK = /<(a|Link)\b((?:(?!<\/?\1\b)[\s\S])*?)>((?:(?!<\/?\1\b)[\s\S])*?)<\/\1>/g
  const hidden = (src: string) => Array.from(src.matchAll(LINK)).filter((m) => /mailto/i.test(m[2]) && !/@|CONTACT_EMAIL|SUPPORT_EMAIL|\.email\b/.test(m[3])).map((m) => m[3].replace(/\s+/g, ' ').trim().slice(0, 60))

  test('anywhere on the site', () => {
    const wrong = [...files('app'), ...files('components')].flatMap((f) => hidden(read(f)).map((w) => `${relative('.', f)}: ${w}`))
    expect(wrong).toEqual([])
    // Addresses built in the library are the only other way to one.
    expect(read('lib/stay-area.ts')).not.toMatch(/`mailto:|'mailto:/)
  })

  test('the scan would catch one, and lets a shown address by', () => {
    expect(hidden('<a href="mailto:x@example.com" className="b">\n  Email us\n</a>')).toEqual(['Email us'])
    expect(hidden('<Link href={`mailto:${CONTACT_EMAIL}`}>Write to us</Link>')).toEqual(['Write to us'])
    expect(hidden('<a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>')).toEqual([])
    expect(hidden('<a href="/contact">Contact us</a>')).toEqual([])
  })
})

describe('what the sheet says is covered', () => {
  test('is what checkout offers: every hotel area, the cruise port and the airport', () => {
    const said = Object.values(PICKUP_COVERED).flat().join(' ')
    // Each area by one of its own names: "Cable Beach & Baha Mar" is said as Cable Beach.
    const areas = Array.from(new Set(Object.values(ZONES).map((z) => z.label)))
    expect(areas.length).toBeGreaterThanOrEqual(7)
    for (const area of areas) expect(area.replace(/^Downtown /, '').split(' & ').some((name) => said.includes(name)), area).toBe(true)
    for (const p of PICKUP_PLACES.filter((x) => x.zone)) {
      const name = p.kind === 'airport' ? /\(NAS\)/ : new RegExp(p.name.replace(/ \(.*$/, ''))
      expect(said, p.name).toMatch(name)
    }
    expect(pickupCovered(nassau)).toEqual([...PICKUP_COVERED.nassau])
  })

  test('a place typed that we already pick up at is answered on the page; one we do not is asked about', () => {
    const covered = (place: string) => { const z = zoneFromPlaceText(place); return !!z && zoneSells(nassau.pricing, z) }
    for (const p of ['Atlantis', 'a villa in Cable Beach', 'Nassau cruise port', 'Grand Hyatt Baha Mar', 'Lynden Pindling airport', 'Albany']) expect(covered(p), p).toBe(true)
    for (const p of ['Harbour Island', 'Valentines Resort, Harbour Island', 'Exuma', 'Freeport', 'Staniel Cay', 'Villa Serena', 'x']) expect(covered(p), p).toBe(false)
    expect(sheet).toContain('if (askAnyway.current !== where && await covers(exp, where))')
  })
})

describe('the sheet', () => {
  const words = Array.from(sheet.matchAll(/\bt\('((?:[^'\\]|\\.)+)'\)/g), (m) => m[1].replace(/\\'/g, "'"))

  test('is in every language the site offers, the places included', () => {
    const keys = [...words, ...Object.values(PICKUP_COVERED).flat()]
    expect(words.length).toBeGreaterThan(20)
    const before = useI18nStore.getState().lang
    try {
      for (const lang of languages.filter((l) => !l.code.startsWith('en'))) {
        useI18nStore.setState({ lang })
        for (const k of keys) {
          const said = useI18nStore.getState().t(k)
          expect(said, `${lang.code}: ${k}`).not.toBe(k)
          for (const slot of ['{place}', '{email}']) expect(said.includes(slot), `${lang.code}: ${k}`).toBe(k.includes(slot))
        }
      }
    } finally {
      useI18nStore.setState({ lang: before })
    }
  })

  test('sends the tour by its id, never books or prices, and tells the guest when it did not go', () => {
    expect(sheet).toContain("kind: 'tour_price', tourId: exp.id, place: where, guests, email: email.trim()")
    expect(sheet).toMatch(/if \(!res\.ok\) \{\s*setWrong\(\{ send:/)
    expect(sheet).not.toMatch(/addItem|addTourToTrip|payment/i)
  })

  test('the address is on it as well, to read and copy', () => {
    expect(sheet).toContain('<a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>')
  })
})

test('the feed waits behind an open sheet: a native dialog has no role attribute, so it is looked for by name too', () => {
  const src = read('components/ExperienceDetail.tsx')
  expect(src).toContain(`querySelectorAll('[role="dialog"], dialog[open]')`)
  expect(src.match(/sheetOnScreen\(\)/g)).toHaveLength(2)
  expect(src.match(/querySelectorAll\('\[role="dialog"\]'\)/g)).toBeNull()
})
