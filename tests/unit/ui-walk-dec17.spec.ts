import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { languages, useI18nStore } from '../../lib/i18n'
import { experiences, priceUnitLabel } from '../../lib/experiences'
import { factsOpenerLabel } from '../../lib/tour-facts'

/**
 * Faults found by walking every page at 320 to 1440 in Chrome and WebKit, each held to its repair. The searches are in
 * header-search.spec.ts and the guest count in party.spec.ts.
 */

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const css = read('app/globals.css')
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('}', at))
}

describe('the header', () => {
  test('pages leave exactly the height it has: no strip of page shows between them', () => {
    const height = read('components/TopNav.tsx').match(/zIndex: 100, height: (\d+)/)?.[1]
    expect(height).toBe('56')
    const tokens = Array.from(css.matchAll(/--nav-h:\s*(\d+)px/g)).map((m) => m[1])
    expect(tokens.length).toBeGreaterThan(0)
    expect(tokens.every((t) => t === height)).toBe(true)
  })
  test('the phone menu names the control for both things it changes', () => {
    expect(read('components/TopNav.tsx')).toContain("{t('Language and currency')}")
  })
})

describe('focus', () => {
  test('the ring follows the control: the site-wide rule sets no corners', () => {
    expect(rule('*:focus-visible')).not.toMatch(/border-radius\s*:/)
    expect(css).toContain(':where(a, summary, [tabindex]):where(:focus-visible) { border-radius: 3px; }')
  })
  test('a field being typed in is ringed in the deep aqua, so red on a form means an error', () => {
    expect(css).toMatch(/:where\(input, select, textarea\):where\(:not\([^)]*\)\):focus-visible \{\s*outline-color: var\(--accent\) !important;/)
    expect(css).not.toContain('#8A6D1F') // a gold ring the login page once had of its own
  })
})

describe('nothing a guest needs is covered or cut off', () => {
  test('the area page\'s bar stays away from its closing links to the foot of the page, the legal links among them', () => {
    const bar = read('components/transfers/AreaStickyBar.tsx')
    expect(bar).toContain('e.isIntersecting || (e.target === end && e.boundingClientRect.top < 0)')
  })
  test('the phone bars carry lines short enough to read whole', () => {
    expect(read('components/transfers/TransfersView.tsx')).toContain('{`From ${formatPrice(airportFrom(airport))} one way`}')
    expect(read('app/transfers/to/[area]/page.tsx')).toContain('<AreaStickyBar label={area.mapName}')
  })
  test('the reel\'s facts wrap whole; no dot is typed where a line can break on it', () => {
    const reel = read('components/ExperienceDetail.tsx')
    expect(reel).toContain('className="reel-facts dot-row"')
    // On a phone only: the wider screens say the same in their own lines.
    expect(css).toContain('.reel-facts.dot-row, .reel-blocked-reason { display: none; }')
    expect(css).toContain('  .reel-facts.dot-row { display: flex; }')
    expect(read('components/StayLine.tsx')).not.toContain('>·<')
    expect(css).toContain('.dot-row > * + *::before')
  })
  test('the gift card fits a 320px phone', () => {
    expect(read('components/GiftCardsView.tsx')).toContain("flex: '1 1 340px', minWidth: 260")
  })
})

describe('what a control says it is', () => {
  test('every guest drop-down has its chevron, and none loses it to a background shorthand', () => {
    const field = read('components/checkout/one-page/fields.tsx')
    expect(field).toContain('className="field-input field-select"')
    const select = field.slice(field.indexOf('<select'), field.indexOf('</select>'))
    expect(select).toContain("backgroundColor: '#fff'")
    expect(select).not.toMatch(/\bbackground: /)
    expect(read('components/PartnerView.tsx')).toContain('className="field-input field-select"')
  })
  test('show password is a drawn eye, never an emoji', () => {
    for (const f of ['app/login/page.tsx', 'app/login/reset/page.tsx']) {
      expect(read(f), f).not.toMatch(/1F441|1F648/)
      expect(read(f), f).toContain('<EyeOff')
    }
  })
  test('the phone\'s comments are a dialog: named, focus kept inside, closed by Escape', () => {
    const reel = read('components/ExperienceDetail.tsx')
    const sheet = reel.slice(reel.indexOf('function MobileCommentsSheet('))
    expect(sheet).toContain('useFocusTrap(sheetRef, onClose)')
    expect(sheet).toMatch(/role="dialog"\s+aria-modal="true"\s+aria-labelledby=/)
  })
  test('a page that is not found offers the tours and the ride, the two its sentence names', () => {
    const page = read('app/not-found.tsx')
    expect(page).toContain('href="/explore"')
    expect(page).toContain('href="/transfers"')
  })
})

describe('the explore page promises only the filters it has', () => {
  const view = read('components/ExploreView.tsx')
  const sentences = /\{t\(FILTERS\s+\? '([^']+)'\s+: '([^']+)'\)\}/.exec(view)
  test('a handful of tours has no category chips, and its sentence offers none', () => {
    expect(view).toContain('const FILTERS = singleExperiences.length > 6')
    expect(view).toContain('{FILTERS && <div className="explore-chips"')
    const [, withChips, without] = sentences!
    expect(withChips).toMatch(/ Filter by what you feel like doing\.$/)
    expect(without).not.toMatch(/filter|feel like doing/i)
  })
  test('with one area there is no area menu, and neither sentence offers one', () => {
    expect(view).toMatch(/\{!onlyZone\(\) && <>\s*<label htmlFor=\{areaId\}/)
    for (const s of sentences!.slice(1)) expect(s).not.toMatch(/where you are staying|your area|nearest/i)
  })
})

describe('a language is the whole page\'s', () => {
  const inLang = <T,>(code: string, run: (t: (k: string) => string) => T): T => {
    const before = useI18nStore.getState().lang
    useI18nStore.getState().setLang(languages.find((l) => l.code === code)!)
    try { return run(useI18nStore.getState().t) } finally { useI18nStore.getState().setLang(before) }
  }
  const units = Array.from(new Set(experiences.map((e) => priceUnitLabel(e.pricing)))).map((u) => u.replace(/^up to \d+ people$/, 'up to {n} people'))
  const keys = [
    'Book Your Airport Transfer', 'Explore Experiences', 'Airport ride from {price}', 'Flexible cancellation', 'Clips', 'Send', 'Next: {title}',
    'Language and currency', 'guest', 'guests', 'Fewer guests', 'More guests', 'We price your trip for this many.', 'Every hotel and its fare',
    'Private rides from Nassau airport', 'No destinations found', 'Nassau tours and day trips',
    'Every tour we sell, private for your group, with your own driver and pickup at your hotel or the cruise port included in the price.',
    'Every tour we sell, private for your group, with pickup at your hotel or the cruise port included in the price. Filter by what you feel like doing.',
    ...units,
    // The reel's facts line is the first two things a tour includes.
    ...Array.from(new Set(experiences.flatMap((e) => (e.included ?? []).slice(0, 2)))),
    ...Array.from(new Set(experiences.map((e) => e.duration))),
    ...Array.from(new Set(experiences.map((e) => factsOpenerLabel(e)))),
    ...Array.from(new Set(experiences.map((e) => factsOpenerLabel(e, 'All details')))),
  ]
  for (const code of ['es', 'es-419', 'fr', 'de', 'pt', 'ja', 'zh', 'ko']) {
    test(`${code}: the first screen, the reel and the header have no English left`, () => {
      const left = inLang(code, (t) => keys.filter((k) => t(k) === k && !(k === 'Clips' && /^(es|fr|de)/.test(code))))
      expect(left).toEqual([])
      expect(inLang(code, (t) => t('Airport ride from {price}'))).toContain('{price}')
      expect(inLang(code, (t) => t('Next: {title}'))).toContain('{title}')
      expect(inLang(code, (t) => t('up to {n} people'))).toContain('{n}')
    })
  }
  test('the Spanish keeps its accents', () => {
    const spanish = read('lib/i18n.ts').split('\n  es: {')[1].split('\n  fr: {')[0]
    expect(spanish).not.toMatch(/\b(Anade|tamano|vehiculo|huespedes|Telefono|Pais|informacion|Ubicacion|Contactanos|Siguenos|Envianos|Musica|Natacion|Paisajistico|Degustacion|Percusion|encriptacion SSL de 256 bits'|vacio)\b/)
  })
  test('a screen reader is told: the page takes the language, and an English page says it is English', () => {
    const shell = read('components/LayoutShell.tsx')
    expect(shell).toContain('document.documentElement.lang =')
    expect(shell).toContain("lang={langCode.startsWith('en') || translatedPage ? undefined : 'en'}")
  })
})

describe('the journal on a phone', () => {
  test('its landscape photos keep their shape', () => {
    expect(css).toContain('.photo-card--wide { aspect-ratio: 4 / 3 !important; }')
    expect(read('components/BlogIndex.tsx').match(/photo-card photo-card--wide/g)).toHaveLength(2)
    expect(read('app/blog/[slug]/page.tsx')).toContain('photo-card photo-card--wide')
  })
})
