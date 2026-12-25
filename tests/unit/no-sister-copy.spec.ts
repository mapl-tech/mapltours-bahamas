import { describe, test, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTACT_EMAIL } from '../../lib/region'

/**
 * This site was built from the code of two sisters, MAPL Tours Jamaica and MAPL Tours Dominican Republic, and their copy
 * turns up in places nobody reads twice: an email's footer listing another country's towns, a checkout that says
 * "Arriving at MBJ", a hint with a Cabarete villa in it. This scans what ships (pages, components, emails, code,
 * functions, the sign-in emails, the MCP manifest and the files served as they are), ignoring comments, for either
 * sister's places, people, partners, airports, currency, domain, phone numbers and the sample drivers of its forms.
 *
 * Three kinds of mention may stay, pinned by count so a new one fails and a cleared one must be taken off the list:
 *  - the sister brand by name, where a page says whose sister this is ("the sister of MAPL Tours Jamaica"), and its
 *    address beside it in llms.txt. The Dominican Republic's is named nowhere (the owner, Dec 20 2026: "Replace all
 *    references of DR");
 *  - the legal pages, which say where the company is registered and whose law applies: the owner's words alone;
 *  - the names of places we do not drive to, in the list that keeps a hotel of the same brand here from being offered
 *    for one there.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SHIPPED = ['app', 'components', 'emails', 'lib', 'netlify', 'supabase/templates', 'mcp', 'public', 'middleware.ts', 'next.config.mjs', 'tailwind.config.ts']

/** Data, not copy: Wise's address rules for every country it serves, both sisters' among them. */
const NOT_COPY = new Set(['lib/referrals/wise-address.json'])

const JAMAICA = [
  '\\bJamaica', 'Jamaïque', 'Jamaika', 'ジャマイカ', '牙买加', '자메이카', 'Sangster', 'Montego', '\\bMoBay\\b', 'Negril', 'Ocho Rios', '\\bOchi\\b', '\\bKingston\\b',
  'Port Antonio', 'Falmouth', 'Runaway Bay', '\\bLucea\\b', '\\bTrelawny\\b', '\\bCollins?\\b', "Dunn'?s River", "Rick'?s Caf", 'mapltours\\.com', 'enterjamaica', 'Bob Marley',
  'Blue Mountains?', '\\bpatois\\b', '\\+1[ -]?\\(?876', '\\b1876\\d{7}\\b', '\\bPJ \\d{4}\\b', 'Devon Brown', 'Samsara', 'West End Road', '🇯🇲',
]
const DOMINICAN = [
  '\\bDominican', 'dominicain', 'Dominikan', 'ドミニカ', '多米尼加', '도미니카', 'Puerto[ -]?Plata', 'Sos[uú]a\\b', 'Cabarete', 'Maim[oó]n', 'Cofres[ií]', 'Costambar', 'Playa Dorada',
  'Costa Dorada', 'Damajagua', 'Isabel de Torres', 'Punta Cana', 'B[aá]varo', 'La Romana', 'Saman[aá]\\b', 'Las Terrenas', 'Juan Dolio', 'Santo Domingo', '\\bSantiago\\b', 'Amber Cove',
  'Taino Bay', 'Malec[oó]n', 'San Felipe', 'Luper[oó]n', 'Hispaniola', '\\bnorth coast\\b', 'Iberostar', 'Casa Marina', 'mapltoursdr', 'mapltours\\.do\\b', 'mamajuana', 'merengue',
  '\\+1[ -]?\\(?8[024]9\\b', '\\(8[024]9\\)', '\\b18[024]9\\d{7}\\b', 'Luis Rodr[ií]guez', '\\bA123456\\b', '🇩🇴',
]
/** Their partners, and the people whose films they show. */
const PARTNERS = ['Lasanc', 'Alfredo', 'Runners Adventures', 'Dominican Airport Transfers', 'Blue Collar Traveler', 'Wander World Journeys']
const ANY_CASE = new RegExp([...JAMAICA, ...DOMINICAN, ...PARTNERS].join('|'), 'gi')
/** Codes that are words in lower case ("pop", "sti"): the airports and the currencies, in capitals only. */
const CODES = /\bMBJ\b|\bKIN\b|\bPOP\b|\bSTI\b|\bSDQ\b|\bPUJ\b|\bJMD\b|\bDOP\b|\bJ\$|\bRD\$/g
const hitsIn = (text: string) => [...Array.from(text.matchAll(ANY_CASE), (m) => m[0]), ...Array.from(text.matchAll(CODES), (m) => m[0])]

const SISTER = 'the sister brands by name, where the page says whose sister this is'
const LEGAL = 'legal text: where the company is registered and whose law applies, the owner\'s words alone'
const EXCEPTIONS: Record<string, { count: number; why: string }> = {
  'app/about/page.tsx': { count: 1, why: SISTER },
  'app/careers/page.tsx': { count: 1, why: SISTER },
  'app/press/page.tsx': { count: 2, why: SISTER },
  'components/PartnerView.tsx': { count: 1, why: SISTER },
  'app/llms.txt/route.ts': { count: 2, why: `${SISTER}, with its address` },
  'app/terms/page.tsx': { count: 3, why: LEGAL },
  'app/privacy/page.tsx': { count: 1, why: LEGAL },
  'components/checkout/LegalModal.tsx': { count: 7, why: LEGAL },
  'lib/airport-transfers.ts': { count: 5, why: 'places we do not drive to, so a hotel of the same brand here is never offered for one there' },
}

const READ = /\.(ts|tsx|mjs|mts|js|json|html|txt|svg|xml|webmanifest)$/
function walk(p: string, out: string[] = []): string[] {
  if (!fs.existsSync(p)) return out
  if (fs.statSync(p).isFile()) return READ.test(p) ? [...out, p] : out
  for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.name !== 'node_modules') out = walk(path.join(p, e.name), out)
  return out
}

/** Source with block comments (JS, JSX and markup) and whole-line // comments removed, as tests/unit/brand-name.spec.ts reads it. */
function copyOf(file: string): string {
  return fs.readFileSync(file, 'utf8')
    .replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, '$1')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n')
}
const files = SHIPPED.flatMap((p) => walk(path.join(ROOT, p)))
const rel = (f: string) => path.relative(ROOT, f)

const found: Record<string, string[]> = {}
for (const file of files) {
  if (NOT_COPY.has(rel(file))) continue
  const hits = hitsIn(copyOf(file))
  if (hits.length) found[rel(file)] = hits
}

describe('no sister site\'s copy ships here', () => {
  test('no place, person, airport, currency, partner or domain of either outside the documented exceptions', () => {
    const wrong = Object.entries(found)
      .filter(([f, hits]) => EXCEPTIONS[f]?.count !== hits.length)
      .map(([f, hits]) => `${f}: ${hits.length} (allowed: ${EXCEPTIONS[f]?.count ?? 0}): ${Array.from(new Set(hits)).slice(0, 12).join(', ')}`)
    expect(wrong).toEqual([])
  })

  test('every documented exception still exists, and the sister-brand ones name only the sister brands, in full', () => {
    expect(Object.keys(EXCEPTIONS).filter((f) => !found[f]).map((f) => `${f}: nothing left, remove it from EXCEPTIONS`)).toEqual([])
    for (const [f, e] of Object.entries(EXCEPTIONS)) {
      if (!e.why.startsWith(SISTER)) continue
      // Wrapped lines and JSX read as the sentence a guest reads.
      const words = copyOf(path.join(ROOT, f)).replace(/\s+/g, ' ')
      const named = words.replace(/MAPL Tours Jamaica(?: \(mapltours\.com\))?/g, '')
      expect(hitsIn(named), `${f} names a sister some other way`).toEqual([])
      expect(words, f).toMatch(/MAPL Tours Jamaica/)
    }
  })

  test('the Dominican Republic is named nowhere that ships, but in the words that keep its resorts out of our search', () => {
    // The owner, Dec 20 2026: "Replace all references of DR". The sister line names Jamaica's site alone; Bávaro stays
    // among the places a brand we drive to has another resort, so "Riu Palace Bavaro" is never offered as Nassau's Riu.
    const dominican = new RegExp([...DOMINICAN, 'Dominican Airport Transfers'].join('|'), 'i')
    const codes = /^(POP|STI|SDQ|PUJ|DOP|RD\$)$/
    const named = Object.entries(found).flatMap(([f, hits]) => hits.filter((h) => dominican.test(h) || codes.test(h)).map((h) => `${f}: ${h}`))
    expect(named).toEqual(['lib/airport-transfers.ts: bavaro'])
  })

  test('the scan sees what it should, and reads past what is no sister\'s', () => {
    expect(files.length).toBeGreaterThan(300)
    expect(found['app/about/page.tsx']?.length).toBeGreaterThan(0)
    expect(hitsIn('Arriving at MBJ')).toEqual(['MBJ'])
    expect(hitsIn('a ride to Negril or Ocho Rios')).toEqual(['Negril', 'Ocho Rios'])
    expect(hitsIn('e.g. Villa Serena, Cabarete, near Puerto Plata (POP)')).toEqual(['Cabarete', 'Puerto Plata', 'POP'])
    expect(hitsIn('in Sosúa, or in Sosua; write to contact@mapltoursdr.com')).toEqual(['Sosúa', 'Sosua', 'mapltoursdr'])
    expect(hitsIn('Call +1 829 964 2322 or (809) 555 0100')).toEqual(['+1 829', '(809)'])
    expect(hitsIn('Nothing in your trip yet. 🇩🇴 🇯🇲').sort()).toEqual(['🇩🇴', '🇯🇲'].sort())
    for (const fine of ['items.pop()', 'a toast to Nassau, +1 242 555 0100', 'the Bahamian dollar, B$', 'MAPL Tours Bahamas at mapltoursbahamas.com', 'Santiagueros']) expect(hitsIn(fine), fine).toEqual([])
  })
})

/**
 * No inbox, phone number or name that is not this site's to show.
 *
 * A default operations list once named a sister's tour operator's personal inbox in three files, so any deployment
 * without OPERATIONS_EMAIL mailed a guest's name, phone and hotel to another country. An inbox the site mails is either
 * this site's own (lib/region CONTACT_EMAIL) or set in the environment (OPERATIONS_EMAIL, DRIVER_NOTIFY_EMAIL,
 * TOUR_OPERATOR_EMAIL), never typed.
 */
const OTHERS_INBOX = /collinsadventuretours|contact@mapltours\.com|contact@mapltoursdr\.com/i
/** Our partner's own page, phone and inbox: no file that ships holds them, comments included. He is asked by the owner, not by the site. */
const PARTNERS_OWN = /jermainestaxiandtours\.com(?!\/(?:home|taxi_fares))|425[ -]?1789/i
/**
 * The one place his first name and number ship: lib/dispatch DEFAULT_DRIVER, the driver every paid ride is stamped
 * with until he or dispatch names another (owner, Dec 24 2026: "Jermaine needs to automatically be assigned", then
 * "Jermaine would be the fleet manager"). A guest reads them as their driver's name and WhatsApp, as the Dominican
 * Republic site stamps its partner's fleet manager. That literal is taken out of lib/dispatch.ts before the scans
 * below, and nothing else: his company, his page and his inbox still fail anywhere.
 */
const DRIVER_FILE = 'lib/dispatch.ts'
const DEFAULT_DRIVER_LITERAL = /export const DEFAULT_DRIVER\b[^=]*=\s*\{[^}]*\}/
const scanned = (file: string, text: string): string => (rel(file) === DRIVER_FILE ? text.replace(DEFAULT_DRIVER_LITERAL, '') : text)
/** Every personal Gmail address in a text. A fresh expression each call: a shared global one keeps its place. */
const personalInboxes = (text: string): string[] => text.match(/[A-Z0-9._%+-]+@(?:gmail|googlemail)\.com\b/gi) ?? []

describe('no inbox and no contact but this site\'s own ships in the source', () => {
  test('neither sister\'s inbox, nor a sister\'s operator\'s, is anywhere, comments included', () => {
    expect(files.filter((f) => OTHERS_INBOX.test(fs.readFileSync(f, 'utf8'))).map(rel)).toEqual([])
  })

  test('our partner\'s phone and inbox are nowhere, comments included, but in his entry as every ride\'s driver', () => {
    expect(files.filter((f) => PARTNERS_OWN.test(scanned(f, fs.readFileSync(f, 'utf8')))).map(rel)).toEqual([])
  })

  test('that entry is the default driver, his first name and published number, and holds nothing else of his', () => {
    const src = fs.readFileSync(path.join(ROOT, DRIVER_FILE), 'utf8')
    const entry = src.match(DEFAULT_DRIVER_LITERAL)?.[0] ?? ''
    expect(entry).toContain("driver_name: 'Jermaine'")
    expect(entry).toContain("driver_phone: '+1 242 425 1789'")
    expect(entry).not.toMatch(/jermainestaxi|jermaine'?s taxi|@/i)
    // Taken out once, the file holds no other trace of him in what runs.
    expect(copyOf(path.join(ROOT, DRIVER_FILE)).replace(DEFAULT_DRIVER_LITERAL, '')).not.toMatch(/\bjermaine\b|425[ -]?1789/i)
  })

  test('our partner is never named in what runs: only in comments, the data his rates are recorded in, and his entry as every ride\'s driver', () => {
    // "our local partner", "your driver": the family never names an operator to a guest (docs/partners holds who he is),
    // only the person driving them, which since Dec 24 2026 is him unless he names another (DEFAULT_DRIVER_LITERAL above).
    // The fare card says whose fares it carries, as the records beside it do; no page prints that field.
    const RECORDS = new Set(['lib/partner-status.json', 'lib/partner-media.json', 'lib/ride-card.meta.json', 'lib/ride-card.json'])
    const named = files.filter((f) => !RECORDS.has(rel(f))).flatMap((f) => {
      const hits = scanned(f, copyOf(f)).match(/\bjermaine\b|jermaine'?s taxi|jermainestaxi/gi) ?? []
      return hits.length ? [`${rel(f)}: ${hits.length}`] : []
    })
    expect(named).toEqual([])
  })

  test('no personal Gmail address in what runs', () => {
    expect(files.flatMap((f) => personalInboxes(copyOf(f)).map((m) => `${rel(f)}: ${m}`))).toEqual([])
  })

  test('the scan would catch one', () => {
    expect(personalInboxes("const OPS = ['ops@gmail.com']")).toEqual(['ops@gmail.com'])
    expect(personalInboxes('to: "Someone.Else@GoogleMail.com"')).toEqual(['Someone.Else@GoogleMail.com'])
    expect(personalInboxes(CONTACT_EMAIL)).toEqual([])
    expect(OTHERS_INBOX.test("'someone.collinsadventuretours@example.com'")).toBe(true)
    expect(OTHERS_INBOX.test(CONTACT_EMAIL)).toBe(false)
    expect(PARTNERS_OWN.test('info@jermainestaxiandtours.com')).toBe(true)
    expect(PARTNERS_OWN.test('+1 242 425 1789')).toBe(true)
    // A comment is read past, as everywhere in this file: lib/pg-like explains a real bug with one.
    expect(personalInboxes(copyOf(path.join(ROOT, 'lib/pg-like.ts')))).toEqual([])
    expect(personalInboxes(fs.readFileSync(path.join(ROOT, 'lib/pg-like.ts'), 'utf8')).length).toBeGreaterThan(0)
  })
})

/**
 * Nor either sister's accounts. A sister's listing in the footer sends a guest to another company's reviews; its
 * Supabase project is its guests; its sign-in client names it on Google's window.
 */
describe('no account of a sister site', () => {
  const ACCOUNTS: Record<string, string> = {
    vtpbjgguqlwhypayklkr: 'the Dominican site\'s Supabase project',
    '285974148979': 'its Google sign-in client',
    d34874844: 'its Tripadvisor listing',
    '10342248785070399703': 'its Google Business Profile',
    Cdcg1nR5DIePECE: 'its Google review link',
    '61597721995058': 'its Facebook page',
    '344008564': 'its HubSpot portal',
    '3684c4bab7b67b5941d6ff4b38d99056': 'its IndexNow key',
    we_1UlzYb2MCGUtPfFNrPfYvbnQ: 'its Stripe webhook endpoint',
    we_1TQXir2MCGUtPfFNOtATXAEq: 'the Jamaica site\'s Stripe webhook endpoint',
    'com.mapltoursdr': 'the Dominican site\'s name in the MCP registry',
  }
  test('none is anywhere in what ships, comments included', () => {
    const hits = files.flatMap((f) => {
      const src = fs.readFileSync(f, 'utf8')
      return Object.entries(ACCOUNTS).filter(([id]) => src.includes(id)).map(([id, what]) => `${rel(f)}: ${id} (${what})`)
    })
    expect(hits).toEqual([])
  })
})
