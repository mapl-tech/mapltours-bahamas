import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'

/**
 * The contrast check of Dec 21 2026 (the owner: "Audit the site for font color contrast"): every page at 390 and 1440,
 * the main ones at 768 and 1024 too, with the menus, sheets, pickers and form errors open, the buttons hovered, and the
 * words over the films read at twelve moments of each. Each text was compared with the pixels behind it (WCAG AA: 4.5 to
 * 1, 3 to 1 for large words). These are the places that fell short, and what holds them now.
 */
const read = (p: string) => readFileSync(p, 'utf8')
const css = read('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '')
const token = (name: string): string => {
  const v = new RegExp(`${name}:\\s*([^;]+);`).exec(css)![1].trim()
  const ref = /^var\((--[\w-]+)\)$/.exec(v)
  return ref ? token(ref[1]) : v
}
type RGB = [number, number, number]
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB
const over = (c: RGB, a: number, on: RGB): RGB => c.map((v, i) => v * a + on[i] * (1 - a)) as RGB
const lum = (c: RGB) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a: RGB, b: RGB) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
const rule = (sel: string) => { const m = new RegExp(`(?:^|\\})\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm').exec(css); return m ? m[1] : '' }
const WHITE: RGB = [255, 255, 255]

describe('words keep their contrast', () => {
  test('the reviews\' small label is the pale mist: the band is aqua itself, so the light aqua fell to 3.9', () => {
    expect(rule('.rv-eyebrow')).toContain('color: var(--text-on-dark-2);')
    // The lightest ground measured behind it, under the glow at the top of the band.
    expect(ratio(hex(token('--text-on-dark-2')), hex('#036173'))).toBeGreaterThanOrEqual(4.5)
  })

  test('a main button still waiting says so at full strength, never faded: it read 1.4 to 1', () => {
    expect(css).toMatch(/\.btn-primary\.is-off, \.btn-primary\.is-off:hover, \.btn-primary\.is-off:active \{\s*background: var\(--surface\); color: var\(--text-tertiary\);/)
    expect(ratio(hex(token('--text-tertiary')), hex(token('--surface')))).toBeGreaterThanOrEqual(7)
    const rides = read('components/transfers/TransfersView.tsx')
    expect(rides).toContain("className={quote ? 'btn-primary' : 'btn-primary is-off'}")
    expect(rides).not.toContain('opacity: quote ? 1')
    const gifts = read('components/GiftCardsView.tsx')
    expect(gifts).toContain("className={canPurchase || creating ? 'btn-primary' : 'btn-primary is-off'}")
    expect(gifts).not.toContain('opacity: canPurchase ? 1')
  })

  test('the hints in the login fields and the comment box can be read', () => {
    expect(rule('.login-field::placeholder')).toContain('color: var(--text-tertiary);')
    expect(ratio(hex(token('--text-tertiary')), hex('#F0EEE9'))).toBeGreaterThanOrEqual(4.5)
    const a = Number(/rgba\(255, 255, 255, ([\d.]+)\)/.exec(rule('.comment-input::placeholder'))![1])
    const field = hex('#19444D') // the comment sheet's field on a phone, as measured
    expect(ratio(over(WHITE, a, field), field)).toBeGreaterThanOrEqual(4.5)
    expect(read('components/ExperienceDetail.tsx').match(/className="comment-input"/g)).toHaveLength(2)
  })

  test('the partner page\'s headline stands on a deep shade on a phone, whatever the sky behind it', () => {
    expect(read('components/PartnerView.tsx')).toContain('<div className="partner-shade" />')
    const phone = /@media \(max-width: 767px\) \{\s*\.partner-shade \{([^}]*)\}/.exec(css)![1]
    const stops = Array.from(phone.matchAll(/rgba\(23,22,20,([\d.]+)\) (\d+)%/g)).map((m) => ({ a: Number(m[1]), at: Number(m[2]) }))
    // From the foot up to 86% of the photo: the words never reach higher. White over the shade over a white sky.
    for (const s of stops.filter((x) => x.at <= 86)) expect(ratio(WHITE, over([23, 22, 20], s.a, WHITE)), `${s.at}%`).toBeGreaterThanOrEqual(4.5)
  })

  test('the home film\'s outline button is thin glass, and darker under the pointer, not lighter', () => {
    const feed = read('components/FeedView.tsx')
    const ghost = feed.slice(feed.indexOf('className="hero-cta-ghost"'), feed.indexOf("{t('Explore Experiences')}"))
    expect(ghost).toContain("background: 'rgba(255,255,255,0.08)', color: '#fff',")
    expect(rule('.hero-cta-ghost:hover')).toContain('background: rgba(0,0,0,0.22) !important;')
  })

  test('on a phone\'s map the sea\'s name steps aside for the area\'s tag', () => {
    expect(css).toMatch(/@media \(max-width: 480px\) \{\s*\.tm-map \.tm-sea \{ display: none; \}/)
  })
})
