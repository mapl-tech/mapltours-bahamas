import { describe, test, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as region from '../../lib/region'
import { utcOffsetMs } from '../../lib/local-time'

const { ANALYTICS, BRAND, CONTACT_EMAIL, COUNTRY, COUNTRY_CODE, COUNTRY_SHORT, HOME_CITY, SITE_HOST, SITE_ORIGIN, TIME_LABEL, TIME_ZONE } = region

/**
 * lib/region.ts is the one place the site's country, brand, domain and accounts are written, and lib/local-time.ts the
 * one place its clock is read (tests/unit/local-time.spec.ts holds that file to the time-zone database).
 *
 * Nassau changes its clocks twice a year, and the two sites this code comes from never do: they kept one typed offset,
 * found in five spellings when the code was first moved between countries, one of them as minutes (-300) that a search
 * for "5 * 3_600_000" missed. Here any typed one would put half the year's pickups, day-of emails and refund
 * boundaries an hour out. So shipped code may not type an offset, and may not type the zone either.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SHIPPED = ['app', 'components', 'emails', 'lib', 'netlify', 'middleware.ts']
const CODE = /\.(ts|tsx|mts|mjs|js)$/

function walk(p: string): string[] {
  if (!fs.existsSync(p)) return []
  if (fs.statSync(p).isFile()) return [p]
  return fs.readdirSync(p, { withFileTypes: true })
    .filter((e) => e.name !== 'node_modules' && !e.name.startsWith('.'))
    .flatMap((e) => walk(path.join(p, e.name)))
}
const files = (re: RegExp) => SHIPPED.flatMap((top) => walk(path.join(ROOT, top))).filter((f) => re.test(f))
const rel = (f: string) => path.relative(ROOT, f)

describe('the site', () => {
  test('is the Bahamas one', () => {
    expect(BRAND).toBe('MAPL Tours Bahamas')
    expect([COUNTRY, COUNTRY_SHORT, COUNTRY_CODE, HOME_CITY]).toEqual(['The Bahamas', 'Bahamas', 'BS', 'Nassau'])
    expect([TIME_ZONE, TIME_LABEL]).toEqual(['America/Nassau', 'Nassau time'])
    expect(SITE_ORIGIN).toBe(`https://${SITE_HOST}`)
    expect(CONTACT_EMAIL).toBe(`contact@${SITE_HOST}`)
    // Never a sister site's domain, nor one under it.
    expect(SITE_HOST).not.toMatch(/(^|\.)(mapltours\.com|mapltoursdr\.com|mapltours\.do)$/)
  })

  test('its country is written with its article once: never "the The Bahamas"', () => {
    // COUNTRY carries its own article and capital, so a template that adds one prints it twice.
    const wrong: string[] = []
    for (const file of files(CODE)) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/\b[Tt]he (\$\{COUNTRY\}|\{COUNTRY\})/.test(line)) wrong.push(`${rel(file)}:${i + 1} ${line.trim().slice(0, 100)}`)
      })
    }
    expect(wrong).toEqual([])
  })
})

describe('nothing types the clock', () => {
  test('lib/region names the zone and no offset, because no number is Nassau\'s all year', () => {
    expect(Object.keys(region).filter((k) => /OFFSET|UTC/i.test(k))).toEqual([])
    const january = utcOffsetMs(Date.UTC(2027, 0, 15, 12))
    const july = utcOffsetMs(Date.UTC(2027, 6, 15, 12))
    expect([january, july]).toEqual([-18_000_000, -14_400_000])
  })

  // Each pattern is a way some code of this family has written a fixed offset, or a way to write any by hand.
  const TYPED = [
    // The business's own zone, typed, or a sister site's (other zones are fine: the owner's Toronto, the consent region's list).
    { what: 'the zone typed', re: /['"`]America\/(Nassau|Jamaica|Santo_Domingo)['"`]/ },
    { what: 'an offset suffix', re: /['"`][^'"`\n]*T\d\d:\d\d(:\d\d)?[+-]0[45]:?00/ },
    { what: 'an offset on its own', re: /['"`][+-]0[45]:?00['"`]/ },
    { what: 'an offset in hours', re: /\b[45] \* (3_?600_?000|3600e3|36e5|HOUR|HOUR_MS|MS_PER_HOUR|H)\b(?!\s*\*)/ },
    { what: 'an offset in milliseconds', re: /\b(18_?000_?000|14_?400_?000)\b/ },
    { what: 'an offset in minutes', re: /OFFSET_MIN|\b(240|300) \* 60_?000\b|=\s*-(240|300)\b/ },
    // Local midnight as an hour of a UTC date: Date.UTC(y, m, d, 5).
    { what: 'local midnight as a UTC hour', re: /Date\.UTC\([^)]*,\s*[45]\s*\)/ },
    { what: 'a season\'s zone name', re: /['"`](EST|EDT|Etc\/GMT\+[45])['"`]/ },
  ]
  const typedIn = (line: string) => {
    const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/\/\*.*?\*\//g, '')
    return TYPED.filter((t) => t.re.test(code)).map((t) => t.what)
  }
  /**
   * Where the zone itself is written: the constant, and the scheduled functions' own copy, whose bundle does not read
   * the app's TypeScript (tests/unit/cron-clock.spec.ts holds the two to each other).
   */
  const ZONE_HOMES = ['lib/region.ts', 'netlify/lib/nassau-clock.mjs']

  test('no shipped file writes an offset or a zone of its own', () => {
    const wrong: string[] = []
    for (const file of files(CODE)) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        for (const what of typedIn(line)) {
          if (what === 'the zone typed' && ZONE_HOMES.includes(rel(file))) continue
          wrong.push(`${rel(file)}:${i + 1} ${what}: ${line.trim().slice(0, 100)}`)
        }
      })
    }
    expect(wrong).toEqual([])
    for (const home of ZONE_HOMES) expect(fs.readFileSync(path.join(ROOT, home), 'utf8'), home).toContain(`'${TIME_ZONE}'`)
  })

  test('the scan sees each spelling', () => {
    for (const [line, what] of [
      ["const tz = 'America/Nassau'", 'the zone typed'],
      ["Date.parse('2027-07-04T14:30:00-04:00')", 'an offset suffix'],
      ["const SUFFIX = '-05:00'", 'an offset on its own'],
      ['const at = wall + 5 * 3_600_000', 'an offset in hours'],
      ['const OFFSET = 14_400_000', 'an offset in milliseconds'],
      ['const NASSAU = -300', 'an offset in minutes'],
      ['Date.UTC(y, m, d, 4)', 'local midnight as a UTC hour'],
      ["timeZone: 'EST'", 'a season\'s zone name'],
    ]) expect(typedIn(line), line).toContain(what)
    // And reads past a comment, and numbers that are no offset.
    expect(typedIn("// in winter, 'America/Nassau' is 5 * 3_600_000 behind")).toEqual([])
    expect(typedIn('const LEAD = 12 * 3_600_000')).toEqual([])
  })

  // A date printed with no zone comes out in whichever one the machine is in: both receipt pages once told a guest who
  // paid at 1:00 PM "5:00 PM" (the server's UTC), and four emails leaned on the server being in UTC.
  // These few run in the guest's own browser and mean the guest's own day.
  const GUESTS_OWN_DAY = [
    'components/ProfileView.tsx', // "member since July 2026"
    'components/TripTimeBar.tsx', // a local noon of the trip day, read back locally
    'lib/mentions.ts', 'lib/supabase/hooks.ts', 'lib/tour-videos.ts', // when a comment or a clip was posted
  ]
  test('every date shipped code prints names its time zone, or is one of the guest\'s own days in their browser', () => {
    const bare: string[] = []
    for (const file of files(CODE)) {
      const src = fs.readFileSync(file, 'utf8')
      for (const m of Array.from(src.matchAll(/\.toLocale(Date|Time)?String\(|Intl\.DateTimeFormat\(/g))) {
        let end = m.index! + m[0].length
        for (let depth = 1; depth > 0 && end < src.length; end++) depth += src[end] === '(' ? 1 : src[end] === ')' ? -1 : 0
        const call = src.slice(m.index!, end)
        if (/timeZone|WALL_CLOCK/.test(call)) continue
        if (src.startsWith('.resolvedOptions', end)) continue // asks which zone the browser is in; prints nothing
        // A plain toLocaleString with no date option is a number ("1,200").
        if (m[1] === undefined && m[0].startsWith('.toLocale') && !/\b(weekday|month|day|hour|year|dateStyle|timeStyle)\b/.test(call)) continue
        bare.push(rel(file))
      }
    }
    expect(Array.from(new Set(bare)).sort()).toEqual([...GUESTS_OWN_DAY].sort())
  })
})

describe("never a sister site's analytics", () => {
  // Counting Bahamas visitors and bookings in another brand's properties would mix the businesses' numbers and fill
  // its ad audiences. Comments included: an id in a comment is one paste from being the id in the code.
  const SISTER_IDS: Record<string, string[]> = {
    // Its GA4 stream, Ads account, two Meta pixels (the site's and the bio's), Hotjar site and Meta ad account.
    'MAPL Tours Jamaica': ['G-2JVWPL4GBE', 'AW-18126709990', '1607953960710055', '1060325803564034', '6688839', '256162459122082'],
    // Its two GA4 streams and their properties, Tag Manager container, Meta pixel and ad account, and Hotjar site.
    'MAPL Tours Dominican Republic': ['G-K3XEWWTGRQ', 'G-0DMSB9LNLS', '569443395', '569453980', 'GTM-PNTLWTVJ', '1433056861974157', '2008992273395538', '6857406'],
  }
  const IDS = Object.values(SISTER_IDS).flat()

  test('no shipped file names one, and this site configures none of them', () => {
    const found: string[] = []
    for (const file of files(/\.(ts|tsx|mts|mjs|js|json|html)$/)) {
      const src = fs.readFileSync(file, 'utf8')
      for (const [site, ids] of Object.entries(SISTER_IDS)) for (const id of ids) if (src.includes(id)) found.push(`${rel(file)}: ${id} (${site})`)
    }
    expect(found).toEqual([])
    for (const v of Object.values(ANALYTICS)) if (v != null) expect(IDS).not.toContain(String(v))
  })
})
