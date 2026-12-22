import { describe, expect, test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { CATEGORY_COLORS, experiences } from '../../lib/experiences'
import { factsOpenerLabel, pickupPhrase } from '../../lib/tour-facts'
import { PICKUP_COVERED, stayingLine } from '../../lib/stay-area'
import { TOUR_ZONES } from '../../lib/tour-zones'
import { INCLUDED_WORDS } from '../../lib/airport-transfers'
import { COUNTRY } from '../../lib/region'
import { storyLabel } from '../../components/ReelStories'

/**
 * The dictionary (lib/i18n) against the site it translates. Every English string a component can hand to the translator
 * is read from the code, the ones that arrive through a variable included, and each of the seven languages has to hold
 * exactly those: a string with no translation would show in English on a Spanish page, and one the site no longer says
 * is dead weight nobody would dare delete.
 *
 * A new t(something) that is not a plain string fails "every call is understood" until VARIABLES below says what it can
 * hold: one line there.
 */

const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const walk = (d: string): string[] => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : [])
const FILES = ['app', 'components', 'lib'].flatMap(walk).filter((f) => f !== 'lib/i18n.ts')
const parse = (p: string) => ts.createSourceFile(p, read(p), ts.ScriptTarget.Latest, true, p.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
const each = (p: string, visit: (n: ts.Node, sf: ts.SourceFile) => void) => {
  const sf = parse(p)
  const go = (n: ts.Node) => { visit(n, sf); ts.forEachChild(n, go) }
  go(sf)
}

/** The plain strings an expression can be: a literal, or either side of a condition (never the condition itself). */
function strings(e: ts.Expression): string[] {
  if (ts.isStringLiteralLike(e)) return [e.text]
  if (ts.isConditionalExpression(e)) return [...strings(e.whenTrue), ...strings(e.whenFalse)]
  if (ts.isParenthesizedExpression(e)) return strings(e.expression)
  return []
}
/** Every plain string under `name` in a file's object literals, where `beside` is a key of the same object. */
function listed(file: string, name: string, beside: string): string[] {
  const out: string[] = []
  each(file, (n, sf) => {
    if (!ts.isObjectLiteralExpression(n) || !n.properties.some((p) => p.name?.getText(sf) === beside)) return
    for (const p of n.properties) if (ts.isPropertyAssignment(p) && p.name.getText(sf) === name) out.push(...strings(p.initializer))
  })
  return out
}
/** Every plain string in the arrays held under `name` in a file's object literals (a card's steps). */
function listedArray(file: string, name: string): string[] {
  const out: string[] = []
  each(file, (n, sf) => {
    if (ts.isPropertyAssignment(n) && n.name.getText(sf) === name && ts.isArrayLiteralExpression(n.initializer)) for (const x of n.initializer.elements) out.push(...strings(x))
  })
  return out
}
/** Every plain string given to a component's prop, or to one key of an object given to it. */
function given(tag: string, prop: string, key?: string): string[] {
  const out: string[] = []
  for (const f of FILES) if (read(f).includes(`<${tag}`)) each(f, (n, sf) => {
    if (!(ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) || n.tagName.getText(sf) !== tag) return
    for (const a of n.attributes.properties) {
      if (!ts.isJsxAttribute(a) || a.name.getText(sf) !== prop || !a.initializer) continue
      const e = ts.isJsxExpression(a.initializer) ? a.initializer.expression : a.initializer
      if (!e) continue
      if (key && ts.isObjectLiteralExpression(e)) for (const p of e.properties) { if (ts.isPropertyAssignment(p) && p.name.getText(sf) === key) out.push(...strings(p.initializer)) }
      else if (!key) out.push(...strings(e as ts.Expression))
    }
  })
  return out
}

const titles = experiences.map((e) => e.title)
/** What the reel names under a tour's title: its first two inclusions, as components/ExperienceDetail clips them. */
const clipFact = (s: string) => { const cut = s.length <= 26 ? -1 : s.indexOf(' ', 26); return cut === -1 ? s : s.slice(0, cut) }

/** What each variable handed to the translator can hold: the file, the expression, its strings. */
const VARIABLES: [file: RegExp, expression: RegExp, strings: () => string[]][] = [
  [/./, /^(exp|pkg|i|next\.exp|paused\.instead|pausedInfo\.instead|(items|leadTours|singleTours|days)\[0\])\.title$/, () => titles],
  [/ItineraryPanel|OnePageCheckout/, /^item\.title$/, () => titles],
  [/FeedView/, /^title$/, () => titles],
  [/./, /^(exp|leadTours\[0\])\.description$/, () => experiences.map((e) => e.description)],
  [/./, /^(exp|item|pkg|leadTours\[0\])\.duration$/, () => experiences.map((e) => e.duration)],
  // Every kind a tour can be, not only today's three tours': the list is closed (lib/experiences ExperienceCategory).
  [/./, /^exp\.category$/, () => Object.keys(CATEGORY_COLORS)],
  [/ReelCard/, /^tag$/, () => experiences.flatMap((e) => e.tags)],
  [/ReelStories/, /^storyLabel\(exp\.title\)$/, () => titles.map(storyLabel)],
  [/./, /^factsOpenerLabel\(exp\)$/, () => experiences.map((e) => factsOpenerLabel(e))],
  [/./, /^factsOpenerLabel\(exp, 'All details'\)$/, () => experiences.map((e) => factsOpenerLabel(e, 'All details'))],
  // All three units lib/experiences priceUnitLabel can give: the rates desk changes how a tour is priced with no code.
  [/./, /^priceUnitLabel\([\w.[\]]+\.pricing\)$/, () => ['up to {n} people', 'per person', 'for 1 person']],
  [/StayLine/, /^stayingLine\(zone\)$/, () => TOUR_ZONES.map(stayingLine)],
  // Where a tour picks up, in the area sheet's line: "hotel or cruise port pickup", or "hotel or villa pickup" for the ride to the dolphins.
  [/AreaSheet/, /^pickupPhrase\(exp\)$/, () => experiences.map(pickupPhrase)],
  // Where a tour's price already covers pickup, in the "Staying elsewhere?" sheet.
  [/ElsewhereSheet/, /^line$/, () => Object.values(PICKUP_COVERED).flat()],
  [/ExperienceDetail/, /^f$/, () => experiences.flatMap((e) => (e.included ?? []).slice(0, 2).map(clipFact))],
  [/ExploreView/, /^`\$\{COUNTRY\}, beyond the resort`$/, () => [`${COUNTRY}, beyond the resort`]],
  [/./, /^INCLUDED_WORDS$/, () => [INCLUDED_WORDS]],
  [/FeedView/, /^item\.title$/, () => listed('components/FeedView.tsx', 'title', 'desc')],
  [/FeedView/, /^item\.desc$/, () => listed('components/FeedView.tsx', 'desc', 'desc')],
  // The two cards of "Two ways to travel", and the line of facts under them.
  [/FeedView/, /^path\.(kicker|title|body)$/, () => ['kicker', 'title', 'body'].flatMap((k) => listed('components/FeedView.tsx', k, 'kicker'))],
  [/FeedView/, /^path\.cta\.text$/, () => listed('components/FeedView.tsx', 'text', 'href')],
  [/FeedView/, /^step$/, () => listedArray('components/FeedView.tsx', 'steps')],
  [/FeedView/, /^fact\.text$/, () => listed('components/FeedView.tsx', 'text', 'icon')],
  [/TopNav/, /^item\.label$/, () => listed('components/TopNav.tsx', 'label', 'count')],
  [/ExperienceDetail/, /^line$/, () => experiences.flatMap((e) => (e.included ?? []).slice(0, 5))],
  [/FeedView/, /^label$/, () => given('SectionHeader', 'label')],
  [/FeedView/, /^action\.text$/, () => given('SectionHeader', 'action', 'text')],
  [/MobileShort/, /^badge$/, () => given('MobileShort', 'badge')],
  [/Footer/, /^col\.title$/, () => listed('components/Footer.tsx', 'title', 'links')],
  [/Footer/, /^l\.label$/, () => [...listed('components/Footer.tsx', 'label', 'href'), ...titles]],
  [/Footer/, /^label$/, () => listed('components/Footer.tsx', 'label', 'href')],
]

const used = new Set<string>()
const unknown: string[] = []
for (const f of FILES) each(f, (n, sf) => {
  if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression) || !['t', 'unit'].includes(n.expression.text) || !n.arguments[0]) return
  const plain = strings(n.arguments[0])
  if (plain.length) return plain.forEach((s) => used.add(s))
  const text = n.arguments[0].getText(sf)
  const rules = VARIABLES.filter(([file, expression]) => file.test(f) && expression.test(text))
  const found = rules.length === 1 ? rules[0][2]() : []
  if (!found.length) unknown.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} t(${text})`)
  found.forEach((s) => used.add(s))
})
/**
 * Translations kept ready for words their component prints without t(): the phrase, the component, and how it stands
 * there. None now.
 */
const READY: [phrase: string, file: string, written: string][] = []
for (const [phrase] of READY) used.add(phrase)

/** The dictionary as written, so a phrase given twice is seen too. */
const DICTIONARY: Record<string, [string, string][]> = {}
each('lib/i18n.ts', (n, sf) => {
  if (!ts.isVariableDeclaration(n) || n.name.getText(sf) !== 'WORDS' || !n.initializer || !ts.isObjectLiteralExpression(n.initializer)) return
  for (const lang of n.initializer.properties) if (ts.isPropertyAssignment(lang) && ts.isObjectLiteralExpression(lang.initializer)) {
    DICTIONARY[lang.name.getText(sf)] = lang.initializer.properties.map((p) => {
      if (!ts.isPropertyAssignment(p) || !ts.isStringLiteralLike(p.name) || !ts.isStringLiteralLike(p.initializer)) throw new Error(`not a plain pair: ${p.getText(sf).slice(0, 80)}`)
      return [p.name.text, p.initializer.text]
    })
  }
})
const LANGS = ['es', 'fr', 'de', 'pt', 'ja', 'zh', 'ko']
/** A phrase with its no-break spaces and curly apostrophes as an English keyboard types them. */
const plain = (s: string) => s.replace(/\u00a0/g, ' ').replace(/\u2019/g, "'")

describe('every language says what the site says, and nothing else', () => {
  test('every call is understood', () => {
    expect(unknown).toEqual([])
    expect(used.size).toBeGreaterThan(150)
    expect(Object.keys(DICTIONARY)).toEqual(LANGS)
    // The reel's clip is copied above: the same rule still stands in the component.
    expect(read('components/ExperienceDetail.tsx')).toContain('function clipFact(text: string, limit = 26)')
    expect(read('components/ExperienceDetail.tsx')).toContain('return included.slice(0, 2).map((i) => clipFact(i))')
  })
  test('a translation kept ready is for words its component still prints', () => {
    for (const [phrase, file, written] of READY) expect(read(file), phrase).toContain(written)
  })
  for (const l of LANGS) test(`${l}: a translation for each string, once, and none the site does not use`, () => {
    const keys = DICTIONARY[l].map(([k]) => k)
    expect(Array.from(used).filter((s) => !keys.includes(s)), 'shown in English').toEqual([])
    expect(keys.filter((k) => !used.has(k)), 'no longer said anywhere').toEqual([])
    expect(keys.filter((k, i) => keys.indexOf(k) !== i), 'given twice').toEqual([])
    expect(keys, 'the same phrases in the same order as Spanish').toEqual(DICTIONARY.es.map(([k]) => k))
    for (const [k, v] of DICTIONARY[l]) {
      expect((v.match(/\{\w+\}/g) ?? []).sort(), k).toEqual((k.match(/\{\w+\}/g) ?? []).sort())
      expect(v.trim(), k).toBe(v)
      expect(v, k).not.toBe('')
    }
  })
})

describe('the translations themselves', () => {
  /** Words that are the same in the two languages; anything else left as the English is an untranslated string. */
  const SAME: Record<string, string[]> = {
    es: ['Clips', 'Tour', 'Tours', '{n} tours', '1 tour', 'Blog', 'Subtotal', 'Total', 'Fort Charlotte', 'Fish Fry', "Queen's Staircase", 'Blue Lagoon Island', 'Dolphin Cay'],
    fr: ['Clips', 'Nature', 'Culture', 'Blog', 'Total', 'Fort Charlotte', 'Fish Fry', "Queen's Staircase", 'Blue Lagoon Island', 'Dolphin Cay'],
    de: ['Clips', 'Tour', 'Transfers', 'Blog', 'Flamingos', 'Fort Charlotte', 'Fish Fry', "Queen's Staircase", 'Blue Lagoon Island', 'Dolphin Cay'],
    pt: ['Blog', 'Subtotal', 'Total', 'Flamingos', 'Fort Charlotte', 'Fish Fry', "Queen's Staircase", 'Blue Lagoon Island', 'Dolphin Cay'],
    ja: ['Fort Charlotte', 'Fish Fry', 'Blue Lagoon Island', 'Dolphin Cay'],
    zh: ['Fort Charlotte', 'Fish Fry', 'Blue Lagoon Island', 'Dolphin Cay'],
    ko: ['Fort Charlotte', 'Fish Fry', 'Blue Lagoon Island', 'Dolphin Cay'],
  }
  const COUNTRY_IN: Record<string, RegExp> = { es: /\blas Bahamas\b/i, fr: /\bles Bahamas\b/i, de: /\bdie Bahamas\b/i, pt: /\bas Bahamas\b/i, ja: /バハマ/, zh: /巴哈马/, ko: /바하마/ }
  const SIGNS = ['Nassau', 'Paradise Island', 'Cable Beach', 'Arawak Cay', 'Ardastra Gardens', 'Fort Charlotte', 'Parliament Square', 'Fish Fry', "Queen's Staircase", 'Blue Lagoon Island', 'Dolphin Cay', 'Dolphin Encounters', 'Atlantis']

  for (const l of LANGS) test(`${l}: no English left, the names as they stand on the signs, the country in its own words`, () => {
    for (const [k, v] of DICTIONARY[l]) {
      if (!SAME[l].includes(k)) expect(plain(v), k).not.toBe(k)
      // A guest looks for the sign, so a name is never translated away; the country is never left in English.
      for (const name of SIGNS) if (k.includes(name)) expect(plain(v), k).toContain(name)
      if (k.includes(COUNTRY)) expect(v, k).toMatch(COUNTRY_IN[l])
      expect(v, k).not.toContain('The Bahamas')
    }
  })

  test('each is punctuated as its language is', () => {
    for (const l of LANGS) for (const [k, v] of DICTIONARY[l]) {
      expect(v, `${l}: ${k}`).not.toMatch(/[\u2013\u2014]/) // no en or em dash
      // A French ? ! : or ; has a space before it that must not let it fall to the next line on its own.
      if (l === 'fr') expect(v, k).not.toMatch(/(?<!\u00a0)[?!:;]/)
      // A straight apostrophe is a typewriter's; in Japanese, Chinese and Korean type a curly one is drawn full width.
      if (['es', 'fr', 'de', 'pt'].includes(l)) expect(v, k).not.toContain("'")
      else expect(v, k).not.toContain('\u2019')
      if (l === 'es') for (const [mark, opens] of [['?', '¿'], ['!', '¡']]) expect(v.split(mark).length, k).toBe(v.split(opens).length)
    }
  })

  test('a driver shows guests around: no separate guide, and nothing promised that nobody has confirmed', () => {
    const CLAIMS = /gu[ií]as?|\bguides?\b|Reiseführer|ガイド|导游|向导|가이드|wi-?fi|aire acondicionado|climatis|klimatisiert|ar-condicionado|エアコン|冷房|空调|에어컨/i
    for (const l of LANGS) for (const [k, v] of DICTIONARY[l]) expect(v, `${l}: ${k}`).not.toMatch(CLAIMS)
  })

  test('nothing of a sister site is left in the file, its comments included', () => {
    expect(read('lib/i18n.ts')).not.toMatch(/dominic|dominik|jama[iïí]|mapltoursdr|puerto plata|sos[uú]a|cabarete|damajagua|maim[oó]n|punta cana|montego|negril|ocho rios|ドミニカ|ジャマイカ|多米尼加|牙买加|도미니카|자메이카|JMD/i)
  })
})

describe('the translations fit where the English fits', () => {
  /** Roughly how wide a phrase is, in letters of the Latin alphabet: a Japanese, Chinese or Korean character takes two. */
  const width = (s: string) => Array.from(s).reduce((w, c) => w + (/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uff60]/.test(c) ? 2 : 1), 0)
  const of = (l: string, k: string) => DICTIONARY[l].find(([key]) => key === k)![1]

  test('a name under a story circle is two short lines (78px, components/ReelStories)', () => {
    for (const l of LANGS) for (const label of Array.from(new Set(titles.map(storyLabel)))) {
      const words = of(l, label).split(' ')
      const twoLines = words.some((_, i) => [words.slice(0, i + 1), words.slice(i + 1)].every((line) => width(line.join(' ')) <= 12))
      expect(twoLines, `${l}: ${of(l, label)}`).toBe(true)
    }
  })

  // Measured at 360px on the reel, where the unit stands beside the button on a line of 256px and neither wraps: "up to
  // 7 people" over "Add to Trip" is the English. A longer pair ran the number of people in under the button.
  test('on a phone the party size and the button beside it share one line', () => {
    for (const l of LANGS) {
      const unit = width(of(l, 'up to {n} people').replace('{n}', '7'))
      expect(unit, l).toBeLessThanOrEqual(15)
      for (const k of ['Add to Trip', 'In your trip', 'Book this instead']) expect(unit + width(of(l, k)), `${l}: ${of(l, k)}`).toBeLessThanOrEqual(29)
    }
  })

  test('the buttons stay on one line', () => {
    for (const l of LANGS) for (const [k, most] of [['Book Your Airport Transfer', 26], ['Explore Experiences', 22], ['Transfers', 12], ['Trip', 8], ['Start your search', 20], ['No thanks', 18], ['Yes, that\u2019s fine', 18]] as const) {
      expect(width(of(l, k)), `${l}: ${of(l, k)}`).toBeLessThanOrEqual(most)
    }
  })
})
