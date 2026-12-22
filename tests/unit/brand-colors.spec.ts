import { describe, expect, test } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { BRAND } from '@/lib/region'
import { mailColors } from '@/emails/_Layout'
import { OG_COLORS } from '@/lib/og/render'

/**
 * The site wears MAPL Tours Bahamas' own colours: the flag's aquamarine, gold and black, as its logo draws them
 * (public/mapl-logo.svg and mapl-logo-dark.svg). Its code came from two sister sites with palettes of their own, so this
 * - holds the tokens in app/globals.css to the logo files, and the emails and share cards to the tokens,
 * - refuses both sisters' colours anywhere the site ships,
 * - works out every contrast ratio a comment claims, so a colour cannot change and leave its promise behind,
 * - keeps white words off the gold (1.6:1), and
 * - leaves the payment step the near-black it has.
 */

const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const css = read('app/globals.css')

function walk(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`
    return statSync(join(ROOT, rel)).isDirectory() ? walk(rel) : /\.(tsx?|mts|css|html)$/.test(name) ? [rel] : []
  })
}
const SHIPPED = ['app', 'components', 'lib', 'emails', 'supabase/templates'].flatMap(walk)

/* ── Colour arithmetic ────────────────────────────────────────────── */

type Rgb = [number, number, number]
type Colour = string | Rgb

/** The tokens in the stylesheet's first :root block, as written. */
const TOKENS: Record<string, string> = {}
const rootStart = css.indexOf(':root {')
for (const m of Array.from(css.slice(rootStart, css.indexOf('\n}', rootStart)).matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm))) TOKENS[m[1]] ??= m[2].trim()

/** A colour as numbers: a hex, or a token by name through whatever it points at. */
function rgb(c: Colour): Rgb {
  if (typeof c !== 'string') return c
  const v = c.startsWith('--') ? TOKENS[c] : c
  const ref = /^var\((--[\w-]+)\)$/.exec(v ?? '')
  if (ref) return rgb(ref[1])
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v ?? '')?.[1]
  if (!h) throw new Error(`${c} is not a plain colour (${v})`)
  const full = h.length === 3 ? h.replace(/./g, '$&$&') : h
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb
}
const hex = (c: Colour) => `#${rgb(c).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
/** `top` at `alpha` laid over `under`. */
const over = (top: Colour, alpha: number, under: Colour): Rgb => {
  const [a, b] = [rgb(top), rgb(under)]
  return a.map((v, i) => v * alpha + b[i] * (1 - alpha)) as Rgb
}
const luminance = (c: Colour) => {
  const [r, g, b] = rgb(c).map((n) => n / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Colour, b: Colour) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}
const hue = (c: Colour) => {
  const [r, g, b] = rgb(c).map((n) => n / 255)
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)]
  const h = hi === r ? (g - b) / (hi - lo) : hi === g ? 2 + (b - r) / (hi - lo) : 4 + (r - g) / (hi - lo)
  return (h * 60 + 360) % 360
}

const WHITE = '#FFFFFF'
const BLACK = '#000000'
const INK = '--text-primary'
/** A photo painted pure white under the plate the site's words sit on: the worst a photo can do to them. */
const PLATE = over(BLACK, 0.62, WHITE)
const WASH = over('--brand-aqua', 0.08, WHITE)
/** The site's one dark card: its colour at the darkest corner and at the lightest. */
const inkCard = Array.from(TOKENS['--ink-card'].matchAll(/#[0-9A-Fa-f]{6}/g), (m) => m[0])
const [CARD_DARK, CARD_LIGHT] = [inkCard[0], inkCard[inkCard.length - 1]]
/** The panel beside a reel runs from --bg-dark up to --bg-dark-warm: text on it is judged on the lighter. */
const PANEL = '--bg-dark-warm'

/* ── The tokens ───────────────────────────────────────────────────── */

describe("the site wears the logo's colours", () => {
  test("the brand tokens are the logo's own, read from the logo files", () => {
    const logo = read('public/mapl-logo.svg').toUpperCase()
    const darkLogo = read('public/mapl-logo-dark.svg').toUpperCase()
    for (const [token, value, files] of [
      ['--brand-aqua', '#00778B', [logo]],
      ['--brand-gold', '#FFC72C', [logo, darkLogo]],
      ['--brand-lagoon', '#0096AC', [logo, darkLogo]],
      ['--brand-shallow', '#3CC4D6', [darkLogo]],
    ] as const) {
      expect(TOKENS[token], token).toBe(value)
      for (const f of files) expect(f, `${value} in the logo`).toContain(value)
    }
  })

  test("every other brand colour is the logo's aqua taken deeper or lighter, never a hue of its own", () => {
    const aqua = hue('--brand-aqua')
    for (const token of ['--brand-deep', '--brand-mist', '--bg-dark', '--bg-dark-warm', '--accent-on-dark', '--text-on-dark-2', '--text-on-dark-3', '--cta-ink']) {
      expect(Math.abs(hue(token) - aqua), `${token} ${TOKENS[token]}`).toBeLessThan(8)
    }
    for (const stop of inkCard) expect(Math.abs(hue(stop) - aqua), `--ink-card ${stop}`).toBeLessThan(8)
    expect(TOKENS['--accent-wash']).toBe('rgba(0, 119, 139, 0.08)')
  })

  test('each role takes the colour it was given', () => {
    for (const [role, value] of [
      // The call to action is the flag's gold with dark ink; everything else that can be pressed is the deep aqua.
      ['--cta', 'var(--brand-gold)'], ['--cta-hover', '#F5B400'], ['--cta-ink', '#10262B'],
      ['--accent', 'var(--brand-deep)'], ['--accent-hover', 'var(--brand-aqua)'], ['--accent-text', 'var(--brand-deep)'],
      ['--accent-on-dark', '#5FD3E0'], ['--focus-ring', 'var(--brand-aqua)'], ['--bg-dark', '#02242C'], ['--bg-dark-warm', '#093640'],
      // The names the shared code uses, each pointing at its role.
      ['--gold', 'var(--cta)'], ['--gold-hover', 'var(--cta-hover)'], ['--gold-ink', 'var(--cta-ink)'],
      ['--gold-text', 'var(--accent-text)'], ['--gold-warm', 'var(--accent-on-dark)'], ['--gold-dim', 'var(--accent-wash)'],
    ]) expect(TOKENS[role], role).toBe(value)
    expect(css).toMatch(/\*:focus-visible \{\s*outline: 2px solid var\(--focus-ring\) !important;/)
    // On the dark sections the ring is the light accent, which reads better there. A Taste of Nassau draws its dark ground
    // in the stylesheet, not in a style attribute, so it is named.
    expect(css).toMatch(/\.footer :focus-visible,\s*\[style\*="--bg-dark"\] :focus-visible,\s*\.fare-section :focus-visible,\s*\.taste :focus-visible \{\s*outline-color: var\(--gold-warm\) !important;/)
  })

  test('the emails and the share cards print the same colours', () => {
    expect(mailColors).toMatchObject({ gold: hex('--brand-gold'), goldInk: hex('--cta-ink'), deep: hex('--brand-deep'), aqua: hex('--brand-aqua') })
    expect(OG_COLORS).toMatchObject({
      gold: hex('--brand-gold'), ink: hex('--cta-ink'), aqua: hex('--brand-deep'), deep: hex('--bg-dark'), onDark: hex('--accent-on-dark'), mist: hex('--brand-mist'),
    })
  })
})

/* ── Nobody else's colours ────────────────────────────────────────── */

/** MAPL Tours Jamaica's: the gold, its ink, its washes and its dark olive, and the green of its flag. */
const JAMAICA = ['C9A94E', 'D6BB63', '1A1508', '5A4A16', '6E5A1C', 'C4A44A', 'A58326', 'E2CB7E', 'E8CB7A', '322B1D', '26231E', '009B3A', 'FFB300', 'A68B3C', 'B7873A', 'B8942F', '8A6224']
/** MAPL Tours Dominican Republic's: the flag's navy and red, its blues, and every step of them the site drew with. */
const DOMINICAN = [
  '002D62', 'CE1126', '0A44A6', '4F8EF7', 'C9D1DC', '001B3D', '7EAEFA', 'B00E20', '9A0C1C',
  '002B5B', '002A5A', '00336D', '000E22', '001632', '000B1A', '000A16', '001833', '062048', '0B2A50', '0E1E36',
  '0066A0', '00B4D8', '7DB0FF', '9CC3FF', 'A9C8FC', 'FF8A94', 'FF6B78', 'E6EDF8', 'E3E9F1', 'E8EEF6', 'F2F6FC',
]
const triple = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',\\s*')
const sisters = (hexes: string[]) => new RegExp(`#(?:${hexes.join('|')})\\b|rgba?\\(\\s*(?:${hexes.map(triple).join('|')})\\b`, 'gi')

/** Left for a reason. */
const LEFT_AS_IS: Record<string, string> = {
  // Inside var(--gold-dim, ...), which is always set, so it never renders; the legal dialog is changed only on the owner's word.
  'components/checkout/LegalModal.tsx': 'a fallback that never renders, in the legal dialog',
}

describe("no sister site's palette is left in what the site ships", () => {
  test.each([['MAPL Tours Jamaica', JAMAICA], ['MAPL Tours Dominican Republic', DOMINICAN]])('%s', (_who, hexes) => {
    const theirs = sisters(hexes)
    const found = SHIPPED.filter((f) => !LEFT_AS_IS[f]).flatMap((f) => {
      const src = read(f)
      return Array.from(src.matchAll(theirs), (m) => `${f}:${src.slice(0, m.index).split('\n').length} ${m[0]}`)
    })
    expect(found).toEqual([])
  })

  test('the exception is still needed (a cleared one comes off the list), and the check sees both spellings', () => {
    for (const f of Object.keys(LEFT_AS_IS)) expect(read(f).match(sisters([...JAMAICA, ...DOMINICAN])), f).toBeTruthy()
    for (const one of ['#c9a94e', 'rgba(201, 169, 78, 0.2)', '#002D62', 'rgb(206,17,38)', 'rgba(90, 74, 22, 0.65)']) expect(one.match(sisters([...JAMAICA, ...DOMINICAN])), one).toBeTruthy()
    for (const one of ['#00778B', 'rgba(0, 119, 139, 0.08)', '#FFC72C']) expect(one.match(sisters([...JAMAICA, ...DOMINICAN])), one).toBeNull()
  })
})

/* ── Every ratio a comment claims ─────────────────────────────────── */

/**
 * What a comment says, word for word, with {} for each number and … for any words between, then the two colours each
 * number is about, in the same order. A list of two pairs in one place means the number is claimed of both.
 * `least` marks a floor ("5.5:1 or more"). When a comment is reworded its row follows it.
 */
type Pair = [Colour, Colour]
interface Claim { says: string; of: Array<Pair | Pair[]>; least?: true }
const same = (says: string, ...of: Claim['of']): Claim => ({ says, of })
const least = (says: string, ...of: Claim['of']): Claim => ({ says, of, least: true })

/** One number's pairs: most are about one, a few about several. The two ends of a pair are a name, a hex or three numbers. */
const isPair = (entry: Pair | Pair[]): entry is Pair => entry.length === 2 && entry.every((c) => typeof c === 'string' || typeof c[0] === 'number')
const pairsOf = (entry: Pair | Pair[]): Pair[] => (isPair(entry) ? [entry] : entry)

const GOLD_AND_INK: Pair = ['--cta-ink', '--cta']

const IN_THE_STYLESHEET: Claim[] = [
  // The tokens.
  same('--bg-dark: … White {}:1, --accent-on-dark {}, the gold {}, --brand-mist {}', [WHITE, '--bg-dark'], ['--accent-on-dark', '--bg-dark'], ['--brand-gold', '--bg-dark'], ['--brand-mist', '--bg-dark']),
  same('--bg-dark-warm: … white {}:1, --accent-on-dark {}', [WHITE, '--bg-dark-warm'], ['--accent-on-dark', '--bg-dark-warm']),
  same('--brand-aqua: … "BAHAMAS": {}:1 on white', ['--brand-aqua', WHITE]),
  same('--brand-gold: … a lone mark on light ({}:1 on white)', ['--brand-gold', WHITE]),
  same('--brand-deep: … on light: {}:1 on white', ['--brand-deep', WHITE]),
  same('--brand-lagoon: … on light ({}:1 on white)', ['--brand-lagoon', WHITE]),
  same("--brand-shallow: … the dark logo's lettering: {}:1 on --bg-dark", ['--brand-shallow', '--bg-dark']),
  same('--brand-mist: … quiet text on the dark sections: {}:1', ['--brand-mist', '--bg-dark']),
  same('--cta-hover: … --cta-ink on it {}:1', ['--cta-ink', '--cta-hover']),
  same('the only text colour on --cta: {}:1', GOLD_AND_INK),
  same('--accent: … white on it {}:1', [WHITE, '--accent']),
  same('--accent-hover: … white on it {}:1', [WHITE, '--accent-hover']),
  same('accent TEXT and icons on a light surface: {} / {} / {}:1 on white, --bg-warm and --surface', ['--accent-text', WHITE], ['--accent-text', '--bg-warm'], ['--accent-text', '--surface']),
  same('accent text, icons and rings on the dark sections: {}:1 on --bg-dark, {} on --bg-dark-warm', ['--accent-on-dark', '--bg-dark'], ['--accent-on-dark', '--bg-dark-warm']),
  same('the aqua wash behind an accent icon or label on light: --accent-text on it {}:1', ['--accent-text', WASH]),
  same('the default focus ring: {}:1 on white, {} on --surface and {} on --bg-dark', ['--focus-ring', WHITE], ['--focus-ring', '--surface'], ['--focus-ring', '--bg-dark']),
  same('(dark ones still get --accent-on-dark, {}:1)', ['--accent-on-dark', '--bg-dark']),
  same("not the brand's gold: {}:1 on their #FBF1DC wash", ['--pending', '#FBF1DC']),
  same('success only (done, paid, added, included): AAA on white, warm and surface, {} / {} / {}', ['--emerald', WHITE], ['--emerald', '--bg-warm'], ['--emerald', '--surface']),
  same("the checkout's red: {}:1 on white", ['--danger', WHITE]),
  same('--text-secondary: … AAA: {} on white, {} on warm, {} on surface', ['--text-secondary', WHITE], ['--text-secondary', '--bg-warm'], ['--text-secondary', '--surface']),
  same('--text-tertiary: … AAA: {} / {} / {}. Still lighter', ['--text-tertiary', WHITE], ['--text-tertiary', '--bg-warm'], ['--text-tertiary', '--surface']),
  same('--brand-mist: {}:1 on --bg-dark, {} on black', ['--text-on-dark-2', '--bg-dark'], ['--text-on-dark-2', BLACK]),
  same("secondary words on a photo's plate: {}:1 over a photo painted white", [over(WHITE, 0.88, PLATE), PLATE]),
  // Focus.
  same('its ring is the deep aqua ({}:1 on white)', ['--accent', WHITE]),
  same('the light accent reads better than the aqua ({}:1 against {})', ['--accent-on-dark', '--bg-dark'], ['--focus-ring', '--bg-dark']),
  same('{}:1 on this card; here it is … ({}:1 at the card\'s lightest corner, {}:1 at its darkest)', ['--focus-ring', CARD_LIGHT], ['--gold-warm', CARD_LIGHT], ['--gold-warm', CARD_DARK]),
  same("Focus: the site's own ring (… {}:1 on white)", ['--focus-ring', WHITE]),
  same('The light accent is {}:1 on the panel at its lightest', ['--gold-warm', PANEL]),
  same('which passes 3:1 on every light ground and on --bg-dark ({}:1)', ['--focus-ring', '--bg-dark']),
  same('it does not on --bg-dark-warm ({}:1) or the ink card', ['--focus-ring', '--bg-dark-warm']),
  // Words on photos.
  same('White 18px keeps {}:1 and the count {}:1 even where the photo is white', [WHITE, PLATE], [over(WHITE, 0.9, PLATE), PLATE]),
  same('which leaves white {}:1 and white at 0.88 (--text-on-photo-2) {}:1', [WHITE, PLATE], [over(WHITE, 0.88, PLATE), PLATE]),
  same('0.62 black keeps {}:1 over a photo painted white', [over(WHITE, 0.94, PLATE), PLATE]),
  same('white on it {}:1 whatever the photo', [WHITE, '--brand-deep']),
  same('white on a dark glass panel, {}:1 even over a white frame', [WHITE, over('#08080A', 0.78, WHITE)]),
  same('White on that is {}:1 even where the photograph underneath is blown to pure white', [WHITE, over(INK, 0.88, WHITE)]),
  same('which the old price chip used, is only {}:1', [WHITE, over(INK, 0.6, WHITE)]),
  same('The accent on the chip with pure white behind: {}:1; white: {}:1', ['--accent-on-dark', over('--bg-dark', 0.92, WHITE)], [WHITE, over('--bg-dark', 0.92, WHITE)]),
  // The gold and its ink.
  same('brand gold with its own ink ({}:1)', GOLD_AND_INK),
  same("the brand's gold with dark ink ({}:1)", GOLD_AND_INK),
  same('Gold surface with its own ink ({}:1)', GOLD_AND_INK),
  same('Gold ink on gold is {}:1', GOLD_AND_INK),
  same('a --gold fill on the white card is {}:1', ['--gold', WHITE]),
  same('the text is --text-secondary, {}:1 on white', ['--text-secondary', WHITE]),
  // Fields, placeholders and edges.
  same("they fell back to Tailwind's grey, {}:1 on white", ['#9CA3AF', WHITE]),
  same('(the gray-400 default measured {}:1)', ['#9CA3AF', '--bg-warm']),
  same('Tailwind default placeholder grey (#9CA3AF), {}-{}:1 on their grounds', ['#9CA3AF', '--surface'], ['#9CA3AF', WHITE]),
  same('the tertiary token measures {}-{}:1', ['--text-tertiary', '--surface'], ['--text-tertiary', WHITE]),
  same("border: 1px solid #8A857C; /* {}:1, the field's edge", ['#8A857C', '--bg-warm']),
  same('#5E5E5E ({}:1 on white)', ['#5E5E5E', WHITE]),
  same('WhatsApp green darkened to {}:1 on the surface', ['#0B6459', '--surface']),
  same("the field's border: {}:1 on white, {}:1 on --bg-warm", ['#857F75', WHITE], ['#857F75', '--bg-warm']),
  same('--tp-placeholder: #6E6A62; /* {}:1 on --bg-warm', ['#6E6A62', '--bg-warm']),
  same('--tp-sent-bg: #E7F2EC; /* under --emerald: {}:1', ['--emerald', '#E7F2EC']),
  same('--tp-waiting-bg: #FBF1DC; /* under --pending: {}:1', ['--pending', '#FBF1DC']),
  same("in the card's own waiting colours ({}:1)", ['--pending', '#FBF1DC']),
  same('quiet under the button ({}:1)', ['--text-tertiary', WHITE]),
  same("The site's 10% hairline is {}:1 on this white card", [over(INK, 0.1, WHITE), WHITE]),
  same("#8A867D, a warm grey from the same family, is {}:1 on white and {}:1 on the field's --bg-warm", ['#8A867D', WHITE], ['#8A867D', '--bg-warm']),
  same('the site\'s field edge: {}:1 on white, so each row reads as a button (WCAG 1.4.11). The hairline was {}:1', ['#857F75', WHITE], [over(INK, 0.16, WHITE), WHITE]),
  same('Outlined controls use a grey-aqua field edge (--town-edge, {}:1 on white', ['#5C7D83', WHITE]),
  same('pills that wrap, 44px tall, the field edge ({}:1)', ['#5C7D83', WHITE]),
  // The rate card.
  same("the light accent with the dark ground's ink, {}:1", ['--bg-dark', '--gold-warm']),
  same('opacity: 1; } /* {}:1 on the light accent', ['--bg-dark', '--gold-warm']),
  same('White 0.78 on --bg-dark is {}:1', [over(WHITE, 0.78, '--bg-dark'), '--bg-dark']),
  // The guests' clips sheet, on --bg-dark-warm.
  same('white ({}:1), var(--text-on-dark-2) ({}:1) and --gold-warm ({}:1)', [WHITE, '--bg-dark-warm'], ['--text-on-dark-2', '--bg-dark-warm'], ['--gold-warm', '--bg-dark-warm']),
  same('gold text on the dark sheet (--gold-warm, {}:1 on', ['--gold-warm', '--bg-dark-warm']),
  // The desk.
  same('ink {}:1 on white, soft {}:1, faint {}:1 on white and {}:1 on the warm panel, warn {}:1 on white and {}:1 on its tint, ok {}:1 on its tint, bad {}:1 on white and {}:1 on its tint',
    [INK, WHITE], ['--text-secondary', WHITE], ['#6E6A62', WHITE], ['#6E6A62', '--bg-warm'], ['#7A4F00', WHITE], ['#7A4F00', '#FFF1D6'], ['#0F6B45', '#E3F3EA'], ['#B3261E', WHITE], ['#B3261E', '#FBE4E2']),
  same('Fields and controls: {}:1 on white, {}:1 on the warm panel', ['#8A867D', WHITE], ['#8A867D', '--bg-warm']),
  same('Confirm buttons that move money one way or the other (white on each, {}:1)', [[WHITE, '#0F6B45'], [WHITE, '#B3261E']]),
  same('outlined in the warning colour ({}:1 on white)', ['#B3261E', WHITE]),
  // The trip calendar and its dark card.
  same("ink {}:1 and soft {}:1 on white, faint {}:1 on white and {}:1 on the warm fill, a trip-day's edge {}:1", [INK, WHITE], ['--text-secondary', WHITE], ['#6E6A62', WHITE], ['#6E6A62', '--bg-warm'], ['#8A867D', WHITE]),
  same("the worst case: white {}:1, the 72% white of the meta line {}:1, the accent kicker {}:1, the chip's white on its own tint {}:1 (each is higher at the dark corner, where the kicker reads {}:1)",
    [WHITE, CARD_LIGHT], [over(WHITE, 0.72, CARD_LIGHT), CARD_LIGHT], ['--gold-warm', CARD_LIGHT], [WHITE, over('--gold-warm', 0.16, CARD_LIGHT)], ['--gold-warm', CARD_DARK]),
  // The driver portal's sheets.
  least('AA everywhere (text {}:1 or more', [['#57534C', '#F7F4EC'], ['#6E6A62', '#F7F4EC'], ['#1D7A50', '#F7F4EC'], ['#7A5A08', '#F7F4EC'], ['#B01C0C', '#F7F4EC']]),
  same('the field edge {}:1 on white', ['#8A8378', WHITE]),
  // Comments and mentions.
  same('switch track off: {}:1 against a white card', ['#76726A', WHITE]),
  same('an error line on the dark panels: {}:1', ['#FF9B85', PANEL]),
  same("--gold-warm on the reel panel's … is {}:1; --gold-text on white {}:1", ['--gold-warm', PANEL], ['--gold-text', WHITE]),
  // Referrals.
  least('on ink, white and the light accent, {}:1 or more', [[WHITE, CARD_LIGHT], ['--accent-on-dark', CARD_LIGHT]]),
  same('marks and labels on the dark band: {}:1', ['--accent-on-dark', '--bg-dark']),
  least('its eyebrow and focus ring, {}:1 or more on --ink-card', [['--accent-on-dark', CARD_LIGHT], ['--accent-on-dark', CARD_DARK]]),
  same('--ref-mint: #8FD3B0; /* "copied" on ink: {}:1', ['#8FD3B0', CARD_LIGHT]),
  same('--ref-field-edge: #857F75; /* {}:1 on white', ['#857F75', WHITE]),
  same('--ref-live-bg: #E7F2EC; /* under --emerald: {}:1', ['--emerald', '#E7F2EC']),
  same('--ref-held-bg: #FBF1DC; /* under --pending: {}:1', ['--pending', '#FBF1DC']),
  same('--ref-coming-bg: #FBF6E7; /* under --pending: {}:1', ['--pending', '#FBF6E7']),
  same('--ref-danger-bg: #FBEAEC; /* under --danger: {}:1', ['--danger', '#FBEAEC']),
  same('--ref-ask-bg: #FFF7F8; /* under --danger: {}:1; under --text-primary: {}:1', ['--danger', '#FFF7F8'], [INK, '#FFF7F8']),
]

/** Read off a photo, a film or an earlier state, so no pair of colours can settle it: each row says what it was read off. */
const READ_OFF_PIXELS: string[] = [
  'measured {}:1 on the overlay band and {}:1 on the green button', // an earlier ring, over a reel
  'the site\'s olive ring measured under {}:1 on it', // the same
  'The olive ring measured {} to {}:1 there', // the same, over photos
  'measured {}:1 against its white icon', // an earlier reel button, over a white frame
  'the card-wide gradients it replaced measured {} to {}:1 on the real photos', // earlier fades
  "the sister sites' shade held {} to {} times the contrast the words needed", // the hero film, under the old shade
  'slice by slice, at {}:1 on a phone and {} at 1440 (large text, 3:1 needed), and every other word at {}:1 or more', // the hero film, scratch script hero-contrast.mjs
  'white 13px measures {}:1 or better even over a white frame', // a clip's own fade
  'these labels measured {} to {}:1', // the footer pages' photos before the chip
  'The unread border is {}:1 against the page', // the profile's page colour, under the row's own edge
  'The {}:1 square was shorter than the hero text stack', // a shape, not a contrast
]

/** The rules' own thresholds (WCAG 1.4.3, 1.4.6 and 1.4.11), which a comment names without claiming them of a colour. */
const THRESHOLDS = ['3', '4.5', '7']

const NUMBER = '(\\d+(?:\\.\\d+)?)'
const flat = (src: string) => src.replace(/\n\s*(?:\*|\/\/)\s+/g, ' ').replace(/\s+/g, ' ')
const pattern = (says: string) =>
  new RegExp(says.replace(/[.*+?^$()|[\]\\/]/g, '\\$&').replace(/\{\}/g, NUMBER).replace(/ … /g, '(?:(?!\\*\\/).)*? ').replace(/…/g, '(?:(?!\\*\\/).)*?'), 'g')

/** A claim holds when the number is the ratio, rounded or cut to the figures it is given in. */
const holds = (claimed: string, actual: number, floor = false) => {
  const unit = 10 ** -(claimed.split('.')[1]?.length ?? 0)
  const n = Number(claimed)
  if (floor) return actual >= n - 0.005
  return actual >= n - unit / 2 - 0.01 && actual < n + unit + 0.005
}

/** The line of the file a run of its flattened words starts on. */
function lineOf(src: string, words: string): number {
  const start = words.split(' ').slice(0, 5).map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('[\\s*/]+')
  return src.slice(0, src.search(new RegExp(start))).split('\n').length
}

/** Every claim that does not hold, in words: where it is, what it says and what the colours measure. */
function wrong(file: string, src: string, claims: Claim[], gone: (c: Claim) => string[] = () => []): string[] {
  const text = flat(src)
  const out: string[] = []
  for (const c of claims) {
    const found = Array.from(text.matchAll(pattern(c.says)))
    if (!found.length) out.push(...gone(c))
    for (const m of found) {
      expect(m.length - 1, c.says).toBe(c.of.length)
      const off = c.of.flatMap((entry, i) => pairsOf(entry).map(([a, b]) => contrast(a, b)).filter((actual) => !holds(m[i + 1], actual, c.least)).map((actual) => `${m[i + 1]} is ${actual.toFixed(2)}`))
      if (off.length) out.push(`${file}:${lineOf(src, m[0])} ${off.join(', ')} ("${m[0].length > 110 ? `${m[0].slice(0, 110)}…` : m[0]}")`)
    }
  }
  return out
}

/** The same, for the comments beside the markup. */
const PALETTE_OF_AVATAR = Array.from(read('components/Avatar.tsx').matchAll(/^\s+'(#[0-9A-F]{6})', \/\//gm), (m) => m[1])
const IN_THE_CODE: Record<string, Claim[]> = {
  'app/driver/login/page.tsx': [same('the light accent on the dark band: {}:1', ['#5FD3E0', '--bg-dark'])],
  'components/driver/DriverShell.tsx': [same('the light accent on the dark band: {}:1', ['#5FD3E0', '--bg-dark'])],
  'components/driver/DriverDashboard.tsx': [
    same("'#6E6A62' // {}:1 on white", ['#6E6A62', WHITE]),
    least('the light accent, on the dark card only ({}:1 or more)', [['#5FD3E0', CARD_LIGHT], ['#5FD3E0', CARD_DARK]]),
    same('#0B6459 keeps the WhatsApp identity while giving white text {}:1', [WHITE, '#0B6459']),
  ],
  'components/connect/tokens.ts': [same('the light accent that reads there ({}:1)', ['--gold-warm', '--bg-dark'])],
  'components/Avatar.tsx': [same('white on each: {}, {}, {}, {}, {}, {}, {}, {}', ...PALETTE_OF_AVATAR.map((c): Pair => [WHITE, c]))],
  'components/TopNav.tsx': [same('White on the … gold is {}:1', [WHITE, '--gold']), same('white on it is {}:1', [WHITE, '--gold-text'])],
  'components/TripTimeBar.tsx': [same('Text, so --gold-text (… {}:1 on its wash)', ['--gold-text', WASH]), same('the brick red DayFlow and the checkout dialog use ({}:1 on the light page)', ['#B3261E', '--bg-warm'])],
  'components/ProfileView.tsx': [same('--gold-text on --border-strong measures {}:1', ['--gold-text', over(INK, 0.16, WHITE)])],
  'components/ExperienceDetail.tsx': [same('The light accent, {}:1', ['--gold-warm', PANEL])],
  'components/LanguageSwitcher.tsx': [same("'var(--text-tertiary)', // {}:1 on --bg-dark-warm", ['--text-on-dark-2', '--bg-dark-warm'])],
  'components/GiftCardsView.tsx': [same('white on it with a white photo behind is {}:1', [WHITE, over('--bg-dark', 0.65, WHITE)])],
  'components/MobileShort.tsx': [
    same('on 0.5 black it keeps {}:1 over a white one', [WHITE, over(BLACK, 0.5, WHITE)]),
    same('white keeps {}:1 over a white frame ({} at 0.55)', [WHITE, PLATE], [WHITE, over(BLACK, 0.55, WHITE)]),
  ],
  'components/SaveButton.tsx': [same('the white heart on 0.4 read {}:1 over a white sky', [WHITE, over(BLACK, 0.4, WHITE)])],
  'components/FeedView.tsx': [
    same('Dark ink on the gold ({}:1)', GOLD_AND_INK),
    same('white on the dark card, {}:1', [WHITE, over(WHITE, 0.08, '--bg-dark')]),
    same('a white 0.12 frost on the plate measured {}:1 over a photo painted white; 0.32 black with a hairline keeps {}:1', [WHITE, over(WHITE, 0.12, PLATE)], [WHITE, over(BLACK, 0.32, PLATE)]),
  ],
  'components/ExploreView.tsx': [same('A {}:1 edge: the field must read as a field', ['#8A857C', '--bg-warm'])],
  'components/transfers/TransfersView.tsx': [
    same('{}:1 on --bg-warm (#FAF9F7)', ['#B42318', '--bg-warm']),
    same('the only boundary left is a --border hairline at {}:1', [over(INK, 0.1, '--bg-warm'), '--bg-warm']),
    same('White fill alone does not fix that ({}:1 against the panel)', [WHITE, '--bg-warm']),
    same('#8B8A88 measures {}:1 against the panel and {}:1 against the fill', ['#8B8A88', '--bg-warm'], ['#8B8A88', WHITE]),
  ],
  'lib/experiences.ts': [same("The logo's deep aqua for culture, music, food and water ({}:1 on white); adventure a poinciana red ({}) and nature its green ({})", ['#005566', WHITE], ['#A50E1E', WHITE], ['#0A5C30', WHITE])],
}

describe('every contrast ratio a comment claims', () => {
  test('in the stylesheet, is the one its two colours have', () => {
    expect(wrong('app/globals.css', css, IN_THE_STYLESHEET)).toEqual([])
  })

  test('beside the markup, is the one its two colours have', () => {
    const gone = (c: Claim) => [`no comment says "${c.says}" any more: give its row the new words, or take it out`]
    expect(Object.entries(IN_THE_CODE).flatMap(([file, claims]) => wrong(file, read(file), claims, gone))).toEqual([])
  })

  test('and no comment in the stylesheet claims one that nothing here works out', () => {
    const text = flat(css)
    const covered: Array<[number, number]> = [...IN_THE_STYLESHEET.map((c) => c.says), ...READ_OFF_PIXELS].flatMap((says) =>
      Array.from(text.matchAll(pattern(says)), (m): [number, number] => [m.index!, m.index! + m[0].length]))
    const loose = Array.from(text.matchAll(/(\d+(?:\.\d+)?):1(?![\d])/g))
      .filter((m) => !THRESHOLDS.includes(m[1]))
      .filter((m) => !covered.some(([from, to]) => m.index! >= from && m.index! < to + 3))
      .map((m) => text.slice(Math.max(0, m.index! - 70), m.index! + 40))
    expect(loose).toEqual([])
  })

  test('the focus ring passes 3:1 on every light ground and on the dark sections, where it needs no rule of its own', () => {
    for (const ground of [WHITE, '--bg-warm', '--surface', '--surface-hover', '--card-bg', '--bg-dark', '#F4F1EB']) expect(contrast('--focus-ring', ground), ground).toBeGreaterThanOrEqual(3)
    // The lighter dark grounds are too close to it, so whatever can be pressed on one of them carries the light accent's ring.
    for (const ground of ['--bg-dark-warm', CARD_LIGHT]) {
      expect(contrast('--focus-ring', ground), ground).toBeLessThan(3)
      expect(contrast('--accent-on-dark', ground), ground).toBeGreaterThanOrEqual(3)
    }
    for (const scope of ['.reel-panel', '.partner-ref-card', '.clips-dark', '.cal-next']) expect(css, scope).toMatch(new RegExp(`\\${scope} :focus-visible \\{ outline-color: var\\(--gold-warm\\) !important; \\}`))
    expect(css).toMatch(/\.ref-hero :focus-visible \{ outline: 3px solid var\(--ref-gold-hi\) !important;/)
  })

  test("a category's label clears AAA on white and the warm page, and AA everywhere", async () => {
    const { CATEGORY_COLORS } = await import('@/lib/experiences')
    for (const [category, colour] of Object.entries(CATEGORY_COLORS)) {
      for (const ground of [WHITE, '--bg-warm']) expect(contrast(colour, ground), `${category} on ${ground}`).toBeGreaterThanOrEqual(7)
      expect(contrast(colour, '--surface'), `${category} on --surface`).toBeGreaterThanOrEqual(6.99)
    }
  })
})

/* ── The gold is a surface, under dark ink ────────────────────────── */

const GOLD_NAME = '(?:var\\(--(?:gold|gold-hover|cta|cta-hover|brand-gold)\\)|#FFC72C|#F5B400|#E0A200)'
const DARK_INK = ['var(--gold-ink)', 'var(--cta-ink)', '#10262B', '#08080A']

interface Rule { selectors: string[]; body: string }
/** Styles as rules, the ones inside a media query among them. */
const rulesOf = (styles: string): Rule[] => Array.from(styles.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g), (m) => ({
  selectors: m[1].split(',').map((s) => s.replace(/\s+/g, ' ').trim()),
  body: m[2],
}))
const RULES = rulesOf(css)
const declared = (body: string, property: string) => new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+?)(?:\\s*!important)?\\s*(?:;|$)`).exec(body)?.[1].trim()

/** Every rule that paints its ground the gold, with the ink of the words on it: its own, or the one the control wears at rest. */
function goldSurfaces(rules: Rule[]): Array<{ selector: string; ink?: string }> {
  const gold = new RegExp(`^${GOLD_NAME}$`, 'i')
  const atRest = (selector: string) => selector.replace(/:not\([^)]*\)|:hover|:active|:focus-visible/g, '')
  return rules.filter((r) => gold.test(declared(r.body, 'background(?:-color)?') ?? '')).flatMap((r) => r.selectors).map((selector) => ({
    selector,
    ink: rules.filter((r) => r.selectors.includes(selector) || r.selectors.includes(atRest(selector))).map((r) => declared(r.body, 'color')).filter(Boolean).pop(),
  }))
}
const unread = (s: { ink?: string }) => !DARK_INK.some((i) => i.toLowerCase() === s.ink?.toLowerCase())

/** A gold surface in the stylesheet that carries no ink of its own, each with why that is right. */
const GOLD_WITHOUT_WORDS: Record<string, string> = {
  '.reel-checkout:hover': 'its ink is inline, beside the markup (components/ExperienceDetail)',
  '.reel-earn-bubble::after': "the bubble's own tail",
}

/** The object literal an index sits in, braces and all (a template's ${} is balanced, so it counts itself out). */
function objectAround(src: string, at: number): string {
  let from = at
  for (let depth = 0; from > 0; from--) {
    if (src[from] === '}') depth++
    else if (src[from] === '{' && depth-- === 0) break
  }
  let to = at
  for (let depth = 0; to < src.length; to++) {
    if (src[to] === '{') depth++
    else if (src[to] === '}' && depth-- === 0) break
  }
  return src.slice(from + 1, to)
}

/** One property's expression in a style object, up to the comma or line that ends it. */
function expression(object: string, property: string): string | undefined {
  const start = new RegExp(`(?:^|[\\s,{])${property}:\\s*`).exec(object)
  if (!start) return undefined
  let depth = 0, quote = ''
  const from = start.index + start[0].length
  for (let i = from; i < object.length; i++) {
    const c = object[i]
    if (quote) { if (c === quote) quote = '' ; continue }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === ',' && depth === 0) return object.slice(from, i).trim()
  }
  return object.slice(from).trim()
}

/** Every value a pair of expressions takes together, each condition in them tried both ways. */
function together(background: string, colour: string | undefined): Array<[unknown, unknown]> {
  const bare = `${background} ${colour ?? ''}`.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '')
  const names = Array.from(new Set(bare.match(/[A-Za-z_$][\w$]*(?:\.[\w$]+)*/g) ?? [])).filter((n) => !['undefined', 'null', 'true', 'false'].includes(n))
  const safe = (e: string) => names.reduce((s, n, i) => s.split(n).join(`state${i}`), e)
  const run = new Function(...names.map((_, i) => `state${i}`), `return [${safe(background)}, ${colour ? safe(colour) : 'undefined'}]`)
  return Array.from({ length: 2 ** names.length }, (_, bits) => run(...names.map((_n, i) => Boolean(bits & (1 << i)))) as [unknown, unknown])
}

describe('the gold is a surface under dark ink', () => {
  test('white on it is 1.6:1 and so is it on white; its ink is 10:1, and stays over 7 when pressed', () => {
    for (const gold of ['--cta', '--cta-hover']) expect(contrast(WHITE, gold), gold).toBeLessThan(2)
    for (const gold of ['--cta', '--cta-hover', '#E0A200']) expect(contrast('--cta-ink', gold), gold).toBeGreaterThanOrEqual(6.99)
  })

  test('in the stylesheet every gold surface sets the ink of the words on it', () => {
    const surfaces = goldSurfaces(RULES)
    expect(surfaces.length).toBeGreaterThan(15)
    expect(surfaces.filter((s) => !GOLD_WITHOUT_WORDS[s.selector] && unread(s)).map((s) => `${s.selector} (${s.ink ?? 'no ink'})`)).toEqual([])
    for (const selector of Object.keys(GOLD_WITHOUT_WORDS)) expect(surfaces.map((s) => s.selector), selector).toContain(selector)
  })

  test('and beside the markup, whatever state the control is in', () => {
    const found: string[] = []
    let seen = 0
    for (const f of SHIPPED.filter((p) => /\.tsx?$/.test(p))) {
      const src = read(f)
      // Styles written out as a string (an email's one-tap pages, a page's own hover). A hover that sets no ink keeps the
      // one its control wears inline; email-brand.spec reads the emails as they are drawn.
      const unreadStrings = goldSurfaces(rulesOf(src)).filter((s) => unread(s) && (s.ink || !/:hover|:active/.test(s.selector)))
      found.push(...unreadStrings.map((s) => `${f} ${s.selector} (${s.ink ?? 'no ink'})`))
      for (const m of Array.from(src.matchAll(new RegExp(`background(?:Color)?: [^\\n]*'${GOLD_NAME}'`, 'gi')))) {
        const object = objectAround(src, m.index!)
        const background = expression(object, 'background(?:Color)?')
        // No words stand on a rule 1 to 3px tall.
        if (!background || /\bheight: [123]\b/.test(object)) continue
        seen++
        for (const [ground, ink] of together(background, expression(object, 'color'))) {
          if (new RegExp(`^${GOLD_NAME}$`, 'i').test(String(ground)) && !DARK_INK.includes(String(ink))) {
            found.push(`${f}:${src.slice(0, m.index).split('\n').length} (${ink ?? 'no ink of its own'})`)
            break
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(10)
    expect(found).toEqual([])
  })

  test('no word or icon is drawn in it: an accent on a light ground is the deep aqua, on a dark one the light accent', () => {
    const inCss = RULES.filter((r) => ['color', 'fill', 'stroke'].some((p) => new RegExp(`^${GOLD_NAME}$`, 'i').test(declared(r.body, p) ?? ''))).flatMap((r) => r.selectors)
    // This area's mark on the drawn map, ringed in the dark ground.
    expect(inCss).toEqual(['.tm-here'])
    const inCode = SHIPPED.filter((p) => /\.tsx$/.test(p)).flatMap((f) => {
      const src = read(f)
      return Array.from(src.matchAll(new RegExp(`(?<![-\\w])(?:color|fill|stroke)(?::\\s*|=)\\{?["']${GOLD_NAME}`, 'gi')), (m) => `${f}:${src.slice(0, m.index).split('\n').length}`)
    })
    expect(inCode).toEqual([])
  })
})

/* ── The payment step ─────────────────────────────────────────────── */

describe('the payment step keeps the colours it had', () => {
  const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

  test('the card form is near-black, and so are the pay buttons, the phone’s pay bar and the gift card’s payment box', () => {
    for (const f of ['components/checkout/StripePaymentPanel.tsx', 'components/checkout/one-page/DeferredPaymentPanel.tsx']) {
      const src = read(f)
      expect(src, f).toContain("colorPrimary: '#171614',")
      expect(src, f).toContain("'.Tab--selected': { borderColor: '#171614', backgroundColor: '#171614', color: '#fff' },")
    }
    expect(css).toMatch(
      /\[data-checkout-cta\],\s*\.opc-sticky,\s*div:has\(> \.btn-primary\[data-checkout-cta\]:not\(\.opc-pay\)\) \{\s*--accent: #171614;\s*--accent-hover: #2A2926;\s*\}/,
    )
  })

  // Both files are shared with the sister sites as they stand: how a card is taken is proven there, so neither is edited
  // here. The one word that differs is the business name Stripe shows the guest. A change to either file belongs in all
  // the sites at once, and this hash moves with it.
  test('both panels are the sister sites’ own, but for the name of the business given to Stripe', () => {
    expect(sha256(read('components/checkout/StripePaymentPanel.tsx'))).toBe('128773722ead27fc0d1c5343a464a2b0dc73c64852f01085dbc199a5bca049b0')
    const deferred = read('components/checkout/one-page/DeferredPaymentPanel.tsx')
    expect(deferred.split(BRAND).length - 1).toBe(1)
    expect(deferred).toContain(`business: { name: '${BRAND}' },`)
    expect(sha256(deferred.replace(BRAND, 'MAPL Tours'))).toBe('bae749d7e1bd896143365d3a516dc9cdc1fe3963223ce432e770ba33fae0b69e')
  })
})
