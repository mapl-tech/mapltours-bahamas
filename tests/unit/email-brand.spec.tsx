import { beforeAll, describe, test, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@react-email/render'
import { mailColors, maplStyles } from '@/emails/_Layout'
import { BRAND, CONTACT_EMAIL, SITE_ORIGIN } from '@/lib/region'
import { REPLY_PROMISE } from '@/lib/contact'
import { EMAIL_SAMPLES, type EmailSample } from './email-samples'

/**
 * Every email wears this site's brand and nothing of a sister site's: the name in full, the logo at its own size, the
 * gold bar with no word on it, deep aqua labels and links, one airport and one cruise port, and no promise nobody has
 * confirmed. Each template is rendered as it is sent, in each state that changes its words (email-samples.tsx), and read
 * the way a guest reads it. The contact signature (emails/signature-contact.html) is held to the same rules.
 */

const DIR = join(process.cwd(), 'emails')
const TEMPLATES = readdirSync(DIR).filter((f) => f.endsWith('.tsx') && !f.startsWith('_')).map((f) => f.replace(/\.tsx$/, ''))

type Rendered = EmailSample & { html: string; text: string; words: string }
const RENDERED = new Map<string, Rendered>()
const by = (name: string): Rendered => {
  const r = RENDERED.get(name)
  if (!r) throw new Error(`no sample called ${name}`)
  return r
}
beforeAll(async () => {
  for (const x of EMAIL_SAMPLES) {
    // Without React's zero bytes, as lib/email/send sends them.
    const html = (await render(x.element)).replace(/<!--(?!\[if)[\s\S]*?-->/g, '').replace(/\u0000/g, '')
    const text = (await render(x.element, { plainText: true })).replace(/\u0000/g, '')
    RENDERED.set(x.name, { ...x, html, text, words: text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ') })
  }
})

/* ── Reading the markup the way a mail client paints it ──────────────── */

const VOID = new Set(['img', 'br', 'hr', 'meta', 'link', 'input', 'wbr', 'col'])
type Rgb = [number, number, number]
const NAMED: Record<string, string> = { white: '#FFFFFF', black: '#000000' }
function rgb(v: string | undefined): Rgb | null {
  const s = NAMED[(v ?? '').trim().toLowerCase()] ?? (v ?? '').trim()
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s)
  if (m) {
    const h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1]
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
  }
  const f = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/i.exec(s)
  return f ? [Number(f[1]), Number(f[2]), Number(f[3])] : null
}
const hex = (c: Rgb) => `#${c.map((n) => n.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((n) => n / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}
const styleOf = (tag: string) => Object.fromEntries((/ style="([^"]*)"/.exec(tag)?.[1] ?? '').replace(/&quot;/g, '"').split(';').map((d) => {
  const i = d.indexOf(':')
  return i < 0 ? ['', ''] : [d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim()]
}))

interface Painted { text: string; color: Rgb; on: Rgb }
/** Every run of words with the colour it is drawn in and the colour behind it, from the inline styles, inherited as CSS does. */
function painted(html: string): Painted[] {
  const body = html.replace(/<head[\s\S]*?<\/head>/i, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  const stack: Array<{ tag: string; color: Rgb; on: Rgb; hidden: boolean }> = [{ tag: '', color: [0, 0, 0], on: [255, 255, 255], hidden: false }]
  const out: Painted[] = []
  for (const m of Array.from(body.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gi))) {
    const top = stack[stack.length - 1]
    if (m[5] !== undefined) {
      const text = m[5].replace(/&nbsp;|&zwnj;|&#?\w+;/g, ' ').replace(/[\u200b-\u200f\ufeff\u00a0\s]+/g, ' ').trim()
      if (text && !top.hidden) out.push({ text, color: top.color, on: top.on })
      continue
    }
    const tag = m[2].toLowerCase()
    if (m[1]) {
      const i = stack.map((x) => x.tag).lastIndexOf(tag)
      if (i > 0) stack.length = i
      continue
    }
    const st = styleOf(m[0])
    const bgAttr = / bgcolor="([^"]+)"/i.exec(m[0])?.[1]
    const next = {
      tag,
      color: rgb(st.color) ?? top.color,
      on: rgb(st.background ?? st['background-color']) ?? rgb(bgAttr) ?? top.on,
      hidden: top.hidden || /none/.test(st.display ?? '') || st['mso-hide'] === 'all',
    }
    if (!VOID.has(tag) && !m[4]) stack.push(next)
  }
  return out
}

test('the reader of colours reads them: an inherited ground, a bgcolor, a named colour, and nothing hidden', () => {
  const runs = painted('<table><tr><td bgcolor="#FFC72C"><p style="color:#fff">Book</p></td><td style="background:#005566"><a href="x"><span style="color:white">Tours</span></a><br/>rest</td></tr></table><div style="display:none">no</div>plain')
  expect(runs.map((x) => [x.text, hex(x.color), hex(x.on)])).toEqual([
    ['Book', '#FFFFFF', '#FFC72C'], ['Tours', '#FFFFFF', '#005566'], ['rest', '#000000', '#005566'], ['plain', '#000000', '#FFFFFF'],
  ])
  expect(ratio(runs[0].color, runs[0].on)).toBeLessThan(2)
})

describe('the palette', () => {
  test('is the site’s own, and each pair it is used in can be read', () => {
    expect(mailColors).toMatchObject({ gold: '#FFC72C', goldInk: '#10262B', deep: '#005566', aqua: '#00778B', green: '#1D7A50' })
    const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8')
    for (const c of [mailColors.gold, mailColors.goldInk, mailColors.deep, mailColors.aqua]) expect(css.toUpperCase(), c).toContain(c)
    const on = (fg: string, bg: string) => ratio(rgb(fg)!, rgb(bg)!)
    expect(on(mailColors.goldInk, mailColors.gold)).toBeGreaterThanOrEqual(10)
    for (const bg of ['#FFFFFF', '#FAF8F3', '#FCFBF8', mailColors.wash]) expect(on(mailColors.deep, bg), bg).toBeGreaterThanOrEqual(7)
    for (const c of [mailColors.green, mailColors.amber]) expect(on(c, '#FFFFFF'), c).toBeGreaterThanOrEqual(4.5)
    expect(on(mailColors.amber, mailColors.amberWash)).toBeGreaterThanOrEqual(4.5)
    // Why no word is ever white on the gold, or gold on white.
    expect(on('#FFFFFF', mailColors.gold)).toBeLessThan(2)
    expect(maplStyles.eyebrow.color).toBe(mailColors.deep)
    // Our address is one long word: in a list inside a card it widened the email past a 320px phone.
    expect(maplStyles.link).toEqual({ color: mailColors.deep, textDecoration: 'underline', overflowWrap: 'anywhere', wordBreak: 'break-word' })
    // Green says a thing is done, and is nobody's label otherwise.
    expect(maplStyles.eyebrowSuccess.color).toBe(mailColors.green)
  })

  test('the main button is the site\'s one action, gold with dark ink, in every email that has one', () => {
    // The owner, Dec 20 2026: "make sure the emails are branded as well". The family's emails drew it near-black.
    expect([maplStyles.cta.background, maplStyles.cta.color]).toEqual([mailColors.gold, mailColors.goldInk])
    const gold = EMAIL_SAMPLES.filter((x) => by(x.name).html.includes(`background:${mailColors.gold}`))
    expect(gold.length).toBeGreaterThan(20)
    for (const x of EMAIL_SAMPLES) expect(by(x.name).html, x.name).not.toMatch(/background(?:-color)?:#1A1714/i)
  })

  test('every template has a sample, so a new one is held to all of this from its first day', () => {
    expect(Array.from(new Set(EMAIL_SAMPLES.map((x) => x.template))).sort()).toEqual([...TEMPLATES].sort())
    expect(new Set(EMAIL_SAMPLES.map((x) => x.name)).size).toBe(EMAIL_SAMPLES.length)
  })
})

describe.each(EMAIL_SAMPLES.map((x) => x.name))('%s', (sample) => {
  test('the brand in full, the logo at its own size, the gold bar, and the site’s own address in the footer', () => {
    const r = by(sample)
    expect(r.words).toContain(BRAND)
    expect(r.words).not.toMatch(/MAPL Tours(?! Bahamas)/i)
    expect(r.html).toMatch(new RegExp(`<img[^>]*alt="${BRAND}"[^>]*height="59"[^>]*src="${SITE_ORIGIN}/mapl-logo-email-plate\\.png"[^>]*width="128"`))
    expect(r.html).toContain('#FFC72C')
    expect(r.text).toContain('Discover The Bahamas beyond the resort')
    expect(r.text.replace(/\u00a0/g, ' ')).toContain('MAPL Tours Bahamas · Nassau · Paradise Island')
    expect(r.html).toContain(`href="mailto:${CONTACT_EMAIL}"`)
  })

  test('nothing of a sister site: no name, place, airport, partner, address or colour', () => {
    const r = by(sample)
    const all = `${r.html}\n${r.text}`
    expect(all).not.toMatch(/Dominican|Jamaica|mapltoursdr|mapltours\.(com|do)\b/i)
    expect(all).not.toMatch(/Puerto Plata|Sosúa|Cabarete|Maimón|Cofresí|Playa Dorada|Damajagua|Punta Cana|Santo Domingo|Santiago|Amber Cove|Taino Bay|Malecón|Montego|Negril|Sangster|Lasanc|Alfredo|Jermaine|Collin/i)
    expect(all).not.toMatch(/\b(POP|STI|SDQ|PUJ|MBJ)\b/)
    expect(all).not.toMatch(/#CE1126|#B00E20|#002D62|#0A44A6|#4F8EF7|#B7873A|#A58326|#C9A94E|#12563A/i)
    // The component library's own link blue, which a Link with no colour takes.
    expect(all).not.toMatch(/#067df7/i)
  })

  test('every word can be read on what is behind it, none is white on the gold or gold on white, and no run is left unread', () => {
    const runs = painted(by(sample).html)
    expect(runs.length).toBeGreaterThan(5)
    for (const x of runs) {
      expect(ratio(x.color, x.on), `"${x.text.slice(0, 60)}" ${hex(x.color)} on ${hex(x.on)}`).toBeGreaterThanOrEqual(4.5)
      if (hex(x.on) === mailColors.gold) expect(hex(x.color), x.text).toBe(mailColors.goldInk)
      expect(hex(x.color), x.text).not.toBe(mailColors.gold)
    }
  })

  test('every link is this site over https, our inbox, or a place it says it is', () => {
    const r = by(sample)
    const links = Array.from(r.html.matchAll(/<a\b[^>]*>/g)).map((m) => m[0])
    expect(links.length).toBeGreaterThan(0)
    for (const a of links) {
      const href = (/ href="([^"]*)"/.exec(a)?.[1] ?? '').replace(/&amp;/g, '&')
      expect(href, a).toMatch(new RegExp(`^(${SITE_ORIGIN.replace(/\./g, '\\.')}([/?#]|$)|mailto:|tel:|https://wa\\.me/\\d|https://www\\.tripadvisor\\.com/|https://(dashboard\\.)?stripe\\.com|\\{\\{ \\.ConfirmationURL \\}\\}$)`))
      // Coloured here, never left to the component library or the mail client.
      expect(styleOf(a).color, a).toBeTruthy()
    }
  })

  test('reads as this site does: no dash for a pause, the article kept, drivers and guests by the right words, nothing unfilled', () => {
    const r = by(sample)
    expect(r.words).not.toMatch(/[–—]/)
    expect(r.words).not.toMatch(/\bthe The Bahamas\b|\bthe Bahamas\b|\bin Bahamas\b|\byour The\b/)
    expect(r.words).not.toMatch(/collect(s|ed|ing)? you\b/i)
    expect(r.words).not.toMatch(/undefined|\bnull\b|NaN|\[object|Invalid Date/)
    if (!r.internal) expect(r.words).not.toMatch(/\bcustomers?\b|\btravell?ers?\b|\bpax\b/i)
  })

  test('promises nothing nobody has confirmed, and no saving a round trip does not have', () => {
    const r = by(sample)
    expect(r.words).not.toMatch(/air.?condition|\bwi-?fi\b|(water|drinks?) on board|\bguid(e|es|ed)\b|holding (a|your)|\b(on|with) a sign\b|sign (with|showing)|sign language/i)
    expect(r.words).not.toMatch(/per vehicle|whole vehicle|1 to 4|up to 4 people|flat price|four airports|north coast/i)
    expect(r.words).not.toMatch(/\bsave \$|% (less|cheaper)|round-?trip discount/i)
    expect(r.words).not.toMatch(/five-?star|\d(\.\d)? stars?\b|rated \d/i)
  })
})

describe('the words for the airport, the port and the clock', () => {
  test('a time in a ride’s card is Nassau time, said so', () => {
    for (const name of ['TransferConfirmed--round-trip', 'TransferDayOf--arrival', 'DriverUpdate--arrival', 'TravelPartyTrip--ride', 'TransferOperatorAlert', 'DriverPaid']) {
      expect(by(name).words, name).toMatch(/\d{1,2}:\d{2} [AP]M Nassau time/)
    }
  })

  test('from the cruise port, no email speaks of a hotel or a lobby', () => {
    for (const name of ['TransferConfirmed--cruise-port', 'TransferConfirmed--port-to-the-airport', 'TransferDayOf--departure-cruise-port', 'TransferDayOf--no-driver-yet-cruise-port', 'DriverUpdate--departure-cruise-port', 'TravelPartyTrip--ride-from-the-port']) {
      expect(by(name).words, name).toMatch(/\bport\b/i)
      expect(by(name).words, name).not.toMatch(/\bhotels?\b|\blobby\b/i)
    }
  })

  test('a guest flying home is told the hours the airport asks for', () => {
    for (const name of ['TransferConfirmed--round-trip', 'TransferConfirmed--to-the-airport-with-a-code', 'TransferDayOf--departure-tomorrow', 'DriverUpdate--departure']) {
      expect(by(name).words, name).toMatch(/3 hours/)
      expect(by(name).words, name).toMatch(/clear US customs in Nassau, before you board/i)
    }
    expect(by('TransferDayOf--arrival').words).not.toMatch(/3 hours/)
  })
})

describe('how soon a person answers', () => {
  test('is one promise, the site’s own, in every email that makes one: the contact form’s reply said "one business day"', () => {
    expect(REPLY_PROMISE).toContain('within 24 hours')
    const answers = /(writes? back|write back|replies|get back to you|be in touch|answers?) within ([^.,(]+)/gi
    const said = Array.from(RENDERED.values()).flatMap((r) => Array.from(r.words.matchAll(answers)).map((m) => [r.name, m[2].trim()]))
    expect(said.map(([name]) => name)).toEqual(expect.arrayContaining(['ContactAutoReply', 'BookingConfirmed--one-tour', 'AbandonedCartFollowUp--day-3-ride', 'TourUpsell']))
    for (const [name, time] of said) expect(time, name).toMatch(/^24 hours\b/)
    // "Business days" are a bank's, in a refund's email, and nobody else's.
    for (const r of Array.from(RENDERED.values())) if (!/^BookingCancelled/.test(r.name)) expect(r.words, r.name).not.toMatch(/business days?/i)
  })
})

describe('the contact signature', () => {
  const html = readFileSync(join(DIR, 'signature-contact.html'), 'utf8')

  test('is this site’s: its logo, its colours, its addresses, its places', () => {
    expect(html).toContain(`<img src="${SITE_ORIGIN}/mapl-logo-email-plate.png" alt="${BRAND}" width="128" height="59"`)
    expect(html).toContain('border-top:3px solid #FFC72C')
    expect(html).toContain('Discover The Bahamas beyond the resort')
    expect(html).toContain('Nassau &#183; Paradise Island &#183; The Bahamas')
    expect(html).toContain(`href="mailto:${CONTACT_EMAIL}"`)
    for (const href of Array.from(html.matchAll(/href="([^"]+)"/g)).map((m) => m[1])) expect(href).toMatch(new RegExp(`^(${SITE_ORIGIN.replace(/\./g, '\\.')}|mailto:${CONTACT_EMAIL})`))
    expect(html.replace(/MAPL Tours Bahamas/g, '')).not.toMatch(/MAPL Tours/)
    expect(html).not.toMatch(/Dominican|Jamaica|mapltoursdr|Puerto Plata|#CE1126|#002D62|#B7873A/i)
  })

  test('every word can be read, the gold button in dark ink', () => {
    for (const x of painted(html)) {
      expect(ratio(x.color, x.on), `"${x.text}" ${hex(x.color)} on ${hex(x.on)}`).toBeGreaterThanOrEqual(4.5)
      if (hex(x.on) === mailColors.gold) expect(hex(x.color), x.text).toBe(mailColors.goldInk)
    }
  })
})
