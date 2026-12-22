import { describe, test, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { BLOG_POSTS, BLOG_ROUTE_CARDS, blockStrings, type BlogPost } from '@/lib/blog'
import { DESTINATIONS, INCLUDED_PASSENGERS, MAX_TRANSFER_PASSENGERS, ZONES, getTransferPrice, zonePickupLeadMin } from '@/lib/airport-transfers'
import { HOME_AIRPORT } from '@/lib/airports'
import { AIRPORT_TIME_MIN } from '@/lib/booking-window'
import { TRANSFER_AREAS, areaPath } from '@/lib/transfer-areas'
import { TAXI, blogRide, blogRideCheapest, blogRideExtra, blogRideLowest, overTaxi, taxiBetween, taxiByTheHour, taxiFromAirport, usd } from '@/lib/blog-prices'
import { BAGS } from '@/lib/blog-words'
import { TRANSFER_FAQS } from '@/lib/airport-transfers-content'
import record from '../../docs/partners/nassau-fares.json'

/**
 * What the journal says a ride costs, ours and a taxi's, worked out again here from the fare card and from the record of
 * the government's fares (docs/partners/nassau-fares.json), never from the helpers the posts were printed with.
 *
 * A guide writes our price "$61" and anyone else's "US$46". So:
 *  - no post types a "$" figure: ours all come from lib/blog-prices;
 *  - every "$" figure in a ride guide is a fare of the area its sentence names (or the guide's own area), what an extra
 *    guest adds, a bag charge from the rides page, or the difference between the two prices;
 *  - every table is rebuilt cell by cell;
 *  - every taxi fare is the law's, with its toll and its extra passengers.
 */

const ROOT = resolve(__dirname, '../..')
const AREAS = TRANSFER_AREAS.map((a) => a.slug)
const inZone = (area: string) => DESTINATIONS.filter((d) => d.zone === `${HOME_AIRPORT}:${area}`)
type Trip = 'one_way' | 'round_trip'
/** Every price the card charges for an area, a trip and a party: one number while the card prices its hotels alike. */
const fares = (area: string, trip: Trip, party: number) => Array.from(new Set(inZone(area).map((d) => getTransferPrice(d.id, trip, party)!))).sort((a, b) => a - b)
const printed = (xs: number[]) => (xs.length === 1 ? `$${xs[0]}` : `$${xs[0]} to $${xs[xs.length - 1]}`)
const everyFare = (area: string) => new Set((['one_way', 'round_trip'] as const).flatMap((t) => Array.from({ length: MAX_TRANSFER_PASSENGERS }, (_, i) => fares(area, t, i + 1)).flat()))
const extraStep = (trip: Trip) => {
  const steps = AREAS.flatMap((a) => inZone(a).flatMap((d) => Array.from({ length: MAX_TRANSFER_PASSENGERS - INCLUDED_PASSENGERS }, (_, i) => getTransferPrice(d.id, trip, INCLUDED_PASSENGERS + i + 1)! - getTransferPrice(d.id, trip, INCLUDED_PASSENGERS + i)!)))
  return { min: Math.min(...steps), max: Math.max(...steps) }
}
const extraGuest = extraStep('one_way')
/** What an extra guest adds to a round trip: two rides' worth, the extra-guest sentence's second range. */
const extraGuestRound = extraStep('round_trip')
/** The extra-guest sentence, its figures each trip's own: "Each extra guest adds $4 to $6 one way or $9 to $11 to a round trip, up to 7 in all." */
const EXTRA_SENTENCE = /^Each extra guest adds \$(\d+) to \$(\d+) one way or \$(\d+) to \$(\d+) to a round trip, up to (\d+) in all\.$/

/** The law's fare for a party, from the record, the bridge toll added where there is a bridge. */
interface AreaRecord { key: string; lawFirstTwo: number; bridgeToll: number }
const law = (area: string, party: number) => {
  const r = (record.areas as AreaRecord[]).find((a) => a.key === area)!
  return Math.round((r.lawFirstTwo + Math.max(0, party - 2) * record.law.eachExtra + r.bridgeToll) * 100) / 100
}
const asUsd = (n: number) => `US$${Number.isInteger(n) ? n : n.toFixed(2)}`

const post = (slug: string): BlogPost => BLOG_POSTS.find((p) => p.slug === slug)!
/** The guides about a ride, and the areas each is about when a sentence names none. */
const RIDE_GUIDES: Record<string, string[]> = {
  'nassau-airport-transfer-prices': AREAS,
  'nassau-airport-to-atlantis-paradise-island': ['paradise-island'],
  'nassau-airport-to-baha-mar-cable-beach': ['cable-beach'],
  'nassau-airport-to-cruise-port': ['cruise-port'],
  'where-to-stay-nassau': AREAS,
}
const NAMES: Record<string, RegExp> = {
  'paradise-island': /Paradise Island|Atlantis/, 'cable-beach': /Cable Beach|Baha Mar/, downtown: /Downtown Nassau/, 'cruise-port': /cruise port/i,
  'lyford-cay': /Lyford Cay|Love Beach/, 'south-ocean': /South Ocean|Albany/, montagu: /Montagu/,
}
const named = (s: string) => AREAS.filter((a) => NAMES[a].test(s))
const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
const sentences = (s: string) => s.split(/(?<=[.!?])\s+(?=[A-Z[])/)
// "$61", never "US$46" (not ours) and never part of a longer token.
const OURS = /(?<![A-Za-z$])\$([0-9][0-9,]*(?:\.[0-9]+)?)/g
const amounts = (s: string) => Array.from(s.matchAll(OURS), (m) => ({ n: Number(m[1].replace(/,/g, '')), after: s.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 60) }))
const table = (slug: string, caption: RegExp) => {
  const t = post(slug).body.find((b) => b.type === 'table' && caption.test(b.caption))
  if (!t || t.type !== 'table') throw new Error(`${slug} has no table ${caption}`)
  return t
}
const areaOfRow = (cell: string) => {
  const link = /\/transfers\/to\/([a-z-]+)/.exec(cell)
  const found = link ? [link[1]] : named(cell)
  if (found.length !== 1) throw new Error(`"${cell}" names ${found.length} areas`)
  return found[0]
}

const BLOG_FILES = readdirSync(resolve(ROOT, 'lib')).filter((f) => /^blog(-auto(-\d+)?|-posts-[a-z]+)?\.ts$/.test(f))

describe('the journal\'s own source', () => {
  test('the posts are found, and no post types a "$" figure: ours come from the helpers, other prices are US$', () => {
    expect(BLOG_FILES.sort()).toEqual(expect.arrayContaining(['blog-posts-guides.ts', 'blog-posts-rides.ts', 'blog-posts-tours.ts', 'blog.ts']))
    expect(BLOG_POSTS.length).toBeGreaterThanOrEqual(10)
    const typed: string[] = []
    for (const file of BLOG_FILES) {
      // Comments may give an example ("$61"); a post may not.
      const code = readFileSync(resolve(ROOT, 'lib', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).replace(/^\s*\/\/.*$/gm, '')
      code.split('\n').forEach((line, i) => { if (/(?<![US{$])\$[0-9]/.test(line)) typed.push(`${file}:${i + 1} ${line.trim().slice(0, 160)}`) })
    }
    expect(typed).toEqual([])
  })

  test('nothing is printed unrendered', () => {
    for (const p of BLOG_POSTS) for (const s of [p.title, p.seoTitle ?? '', p.excerpt, ...p.body.flatMap(blockStrings)]) {
      expect(s, p.slug).not.toMatch(/\$\{|\b(blog|taxi)[A-Z]\w*\(|\bundefined\b|\bNaN\b|\[object|\bnull\b/)
    }
  })
})

describe('our fares', () => {
  test('every "$" figure in a ride guide is this card\'s, for the area its sentence is about', () => {
    const wrong: string[] = []
    let checked = 0
    for (const [slug, own] of Object.entries(RIDE_GUIDES)) {
      const p = post(slug)
      expect(p, slug).toBeDefined()
      for (const s of [p.title, p.excerpt, ...p.body.filter((b) => b.type !== 'table').flatMap(blockStrings)]) {
        for (const sentence of sentences(plain(s))) {
          const areas = named(sentence).length ? named(sentence) : own
          for (const { n } of amounts(sentence)) {
            checked++
            const ok = areas.some((a) => everyFare(a).has(n) || Math.abs(Math.round(overTaxi(a))) === n)
              || n === extraGuest.min || n === extraGuest.max || [BAGS.extra, BAGS.golf].includes(`$${n}`)
              || (EXTRA_SENTENCE.test(sentence) && (n === extraGuestRound.min || n === extraGuestRound.max))
              || (/starts at/.test(sentence) && n === Math.min(...DESTINATIONS.map((d) => getTransferPrice(d.id, 'one_way')!)))
            if (!ok) wrong.push(`${slug}: $${n} in "${sentence.slice(0, 150)}"`)
          }
        }
      }
    }
    expect(wrong).toEqual([])
    expect(checked).toBeGreaterThanOrEqual(30)
    // The check can fail: the two big resort areas share no fare, so a price printed beside the wrong one is caught.
    expect(Array.from(everyFare('paradise-island')).filter((n) => everyFare('cable-beach').has(n) && n < fares('paradise-island', 'one_way', 1)[0])).toEqual([])
  })

  test('the words after a figure are true: one way, round trip, for 1 or 2 guests, for four', () => {
    let checked = 0
    for (const slug of Object.keys(RIDE_GUIDES)) {
      for (const s of post(slug).body.filter((b) => b.type !== 'table').flatMap(blockStrings)) {
        for (const sentence of sentences(plain(s))) {
          const areas = named(sentence).length ? named(sentence) : RIDE_GUIDES[slug]
          // The extra-guest sentence's "$6 one way" is what a guest adds, not a fare: held whole, each range the trip's own.
          const extra = EXTRA_SENTENCE.exec(sentence)
          if (extra) {
            expect(extra.slice(1, 6).map(Number), `${slug}: ${sentence}`).toEqual([extraGuest.min, extraGuest.max, extraGuestRound.min, extraGuestRound.max, MAX_TRANSFER_PASSENGERS])
            checked++
            continue
          }
          for (const { n, after } of amounts(sentence)) {
            const said = (party: number, trip: Trip) => { checked++; expect(areas.some((a) => fares(a, trip, party).includes(n)), `${slug}: $${n}${after.slice(0, 30)}`).toBe(true) }
            if (/^ one way/.test(after)) said(1, 'one_way')
            if (/^ round trip/.test(after)) said(1, 'round_trip')
            if (/^ for 1 or 2 guests/.test(after)) said(2, 'one_way')
            if (/^ for four/.test(after)) said(4, 'one_way')
          }
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(10)
  })

  test('the fares guide\'s tables: every area, both trips, every party and the drive', () => {
    const t = table('nassau-airport-transfer-prices', /^Private rides from Nassau airport/)
    expect(t.rows.map((r) => areaOfRow(r[0]))).toEqual(AREAS)
    for (const [area, oneWay, roundTrip, drive] of t.rows) {
      const a = areaOfRow(area)
      expect(oneWay, a).toBe(printed(fares(a, 'one_way', 1)))
      expect(oneWay, `${a}: one fare for 1 or 2 guests`).toBe(printed(fares(a, 'one_way', 2)))
      expect(roundTrip, a).toBe(printed(fares(a, 'round_trip', 1)))
      expect(drive, a).toBe(ZONES[`${HOME_AIRPORT}:${a}`].duration.replace(/ from [A-Z]{3}$/, '').replace(/–/g, ' to '))
    }
    const party = table('nassau-airport-transfer-prices', /by party size$/)
    expect(party.head.slice(1)).toEqual(['1 or 2', ...Array.from({ length: MAX_TRANSFER_PASSENGERS - 2 }, (_, i) => String(i + 3))])
    expect(party.rows.map((r) => areaOfRow(r[0]))).toEqual(AREAS)
    for (const [area, ...cells] of party.rows) cells.forEach((c, i) => expect(c, `${area}, ${i + 2}`).toBe(printed(fares(areaOfRow(area), 'one_way', i + 2))))
  })

  test('where to stay: every area with its fare and drive, linked to its page', () => {
    const t = table('where-to-stay-nassau', /areas compared/)
    expect(t.rows.map((r) => /\]\(([^)]+)\)/.exec(r[0])?.[1])).toEqual(TRANSFER_AREAS.map(areaPath))
    for (const [area, , drive, fare] of t.rows) {
      const a = areaOfRow(area)
      expect(fare, a).toBe(printed(fares(a, 'one_way', 1)))
      expect(`${drive} min`, a).toBe(ZONES[`${HOME_AIRPORT}:${a}`].duration.replace(/ from [A-Z]{3}$/, '').replace(/–/g, ' to '))
    }
    expect(t.head[2]).toMatch(/^Minutes/)
    const two = table('where-to-stay-nassau', /side by side/)
    const row = (first: RegExp) => two.rows.find((r) => first.test(r[0]))!
    expect(row(/^Our ride/).slice(1)).toEqual([printed(fares('paradise-island', 'one_way', 1)), printed(fares('cable-beach', 'one_way', 1))])
    expect(row(/^Taxi downtown/).slice(1)).toEqual([asUsd(TAXI.between.downtown['paradise-island']), asUsd(TAXI.between['cable-beach'].downtown)])
  })

  test('each route guide\'s table of ways starts with our fare and the taxi\'s', () => {
    for (const [slug, area] of [['nassau-airport-to-atlantis-paradise-island', 'paradise-island'], ['nassau-airport-to-baha-mar-cable-beach', 'cable-beach']] as const) {
      const t = table(slug, /for two people$/)
      expect(t.rows[0].slice(0, 2).map(plain), slug).toEqual(['Our private ride', printed(fares(area, 'one_way', 2))])
      // The row is also the way to it: a ride in that area.
      expect(DESTINATIONS.find((d) => t.rows[0][0].endsWith(`(/transfers/${d.id})`))?.area, slug).toBe(area)
      expect(t.rows[1].slice(0, 2), slug).toEqual(['Taxi', asUsd(law(area, 2))])
    }
  })

  test('what a bag, an extra guest and a child cost is what the rides page says', () => {
    const t = table('nassau-airport-transfer-prices', /^What changes the price/)
    const row = (first: RegExp) => t.rows.find((r) => first.test(r[0]))!
    const bags = TRANSFER_FAQS.find((f) => /luggage/i.test(f.q))!.a
    expect(row(/^Each person after two/)).toEqual(['Each person after two', asUsd(record.law.eachExtra), `$${extraGuest.min} to $${extraGuest.max}`])
    expect(row(/^A bag/)).toEqual(['A bag past two each', asUsd(record.law.luggage.eachExtraPiece), /Each piece beyond that is (\$[\d.]+)/.exec(bags)![1]])
    expect(row(/^A golf bag/)).toEqual(['A golf bag', asUsd(record.law.luggage.largeDuffelOrBox), /and a golf bag (\$[\d.]+)/.exec(bags)![1]])
    expect(row(/^A child/).slice(1)).toEqual(['Free', 'Free'])
    expect(TRANSFER_FAQS.some((f) => /Children under three travel free/.test(f.a))).toBe(true)
    expect(row(/toll/).slice(1)).toEqual(['US$2, added', 'Included'])
  })
})

describe('the taxi fares beside them', () => {
  test('TAXI is the government\'s table, as the record the fare card is built from has it', () => {
    expect(Object.keys(TAXI.fromAirport).sort()).toEqual([...AREAS].sort())
    for (const r of record.areas as AreaRecord[]) expect(TAXI.fromAirport[r.key], r.key).toBe(r.lawFirstTwo)
    expect(TAXI.includedPassengers).toBe(record.includedPassengers)
    expect(TAXI.extraPassenger).toBe(record.law.eachExtra)
    expect(TAXI.extraBag).toBe(record.law.luggage.eachExtraPiece)
    expect(TAXI.largeBag).toBe(record.law.luggage.largeDuffelOrBox)
    expect(TAXI.firstHour).toEqual({ upToFive: record.law.hourly.upToFiveSeats, larger: record.law.hourly.larger })
    expect(TAXI.bridgeToll).toBe((record.areas as AreaRecord[]).find((a) => a.key === 'paradise-island')!.bridgeToll)
    expect((record.areas as AreaRecord[]).filter((a) => a.bridgeToll > 0).map((a) => a.key)).toEqual(['paradise-island'])
  })

  test('the table that sets them beside ours, for two people and for four', () => {
    const t = table('nassau-airport-transfer-prices', /^The legal taxi fare/)
    expect(t.rows.map((r) => areaOfRow(r[0]))).toEqual(AREAS)
    for (const [area, taxi2, ours2, taxi4, ours4] of t.rows) {
      const a = areaOfRow(area)
      expect([taxi2, ours2, taxi4, ours4], a).toEqual([asUsd(law(a, 2)), printed(fares(a, 'one_way', 2)), asUsd(law(a, 4)), printed(fares(a, 'one_way', 4))])
    }
  })

  test('every "US$" figure in the ride guides is accounted for: the law\'s fare for the area, or a charge named here', () => {
    const OTHER: Record<string, RegExp> = {
      '2': /toll/, '4.40': /extra person|Each person/, '2.20': /./, '3.30': /./,
      '45': /the airport's page has Paradise Island at/, '5': /for each extra passenger/, // nassaulpia.com rounds the law's fares up
      '14': /over the bridge/, '20': /downtown Nassau or the cruise port/, '26': /to Paradise Island/, // between areas, checked below
      '21': /valet parking/, '1.50': /jitney/,
    }
    const wrong: string[] = []
    let fromTheLaw = 0
    for (const slug of Object.keys(RIDE_GUIDES).filter((x) => x !== 'where-to-stay-nassau')) {
      for (const b of post(slug).body) {
        if (b.type === 'sources' || (b.type === 'table' && !/for two people$/.test(b.caption))) continue
        for (const s of b.type === 'table' ? b.rows.map((r) => r.join(' ')) : b.type === 'faq' ? b.items.map((x) => `${x.q} ${x.a}`) : blockStrings(b)) {
          const areas = named(plain(s)).length ? named(plain(s)) : RIDE_GUIDES[slug]
          for (const m of Array.from(plain(s).matchAll(/US\$([0-9]+(?:\.[0-9]+)?)/g))) {
            // For two or for four, and for Paradise Island before the toll is added as well as after it.
            const fare = areas.some((a) => [2, 4].some((n) => [law(a, n), ...(a === 'paradise-island' ? [law(a, n) - 2] : [])].map(asUsd).includes(`US$${m[1]}`)))
            if (fare) fromTheLaw++
            else if (!OTHER[m[1]]?.test(plain(s))) wrong.push(`${slug}: US$${m[1]} in "${plain(s).slice(0, 150)}"`)
          }
        }
      }
    }
    expect(wrong).toEqual([])
    expect(fromTheLaw).toBeGreaterThanOrEqual(8)
  })

  test('the fares for four are the law\'s for four, and for two the law\'s for two', () => {
    const faq = (slug: string, q: RegExp) => { const f = post(slug).body.flatMap((b) => (b.type === 'faq' ? b.items : [])).find((x) => q.test(x.q)); if (!f) throw new Error(`${slug}: no question ${q}`); return f.a }
    expect(faq('nassau-airport-transfer-prices', /taxi from Nassau airport to Paradise Island/)).toContain(`The legal fare is ${asUsd(law('paradise-island', 2) - 2)} for two passengers, and the US$2 bridge toll is added: ${asUsd(law('paradise-island', 2))}. Four people pay ${asUsd(law('paradise-island', 4))}.`)
    expect(faq('nassau-airport-to-atlantis-paradise-island', /for four people/)).toContain(`${asUsd(law('paradise-island', 4))} by law, with the toll.`)
    expect(faq('nassau-airport-to-cruise-port', /for four people/)).toContain(`${asUsd(law('cruise-port', 4))} by law.`)
    expect(plain(post('nassau-airport-to-baha-mar-cable-beach').body.flatMap(blockStrings).join(' '))).toContain(`For four it is ${asUsd(law('cable-beach', 4))}, against ${printed(fares('cable-beach', 'one_way', 4))} with us.`)
    expect(plain(post('nassau-airport-to-cruise-port').body.flatMap(blockStrings)[0])).toContain(`a taxi is ${asUsd(law('cruise-port', 2))} for two by law`)
  })

  test('the sentence that compares the whole card says the biggest difference, and where ours is lower', () => {
    const said = post('nassau-airport-transfer-prices').body.flatMap(blockStrings).find((s) => /^For two people, ours is/.test(s))!
    const gaps = AREAS.map((a) => ({ a, by: fares(a, 'one_way', 2)[0] - law(a, 2) })).sort((x, y) => y.by - x.by)
    const lower = gaps.filter((g) => g.by < 0)
    if (gaps[0].by > 0) {
      expect(said).toContain(`at most $${gaps[0].by} more than the legal taxi fare`)
      expect(named(said.split('(')[1].split(')')[0])).toEqual([gaps[0].a])
    } else expect(said).toContain('ours is never more than the legal taxi fare')
    if (lower.length === 1) {
      const clause = /and \$(\d+) less to ([^.]+)\./.exec(said)!
      expect(Number(clause[1])).toBe(-lower[0].by)
      expect(named(clause[2])).toEqual([lower[0].a])
    } else expect(/less to/.test(said)).toBe(lower.length > 0)
  })

  test('each route guide\'s own comparison ("US$… less than our ride") is the difference for two', () => {
    for (const [slug, area] of [['nassau-airport-to-atlantis-paradise-island', 'paradise-island'], ['nassau-airport-to-baha-mar-cable-beach', 'cable-beach']] as const) {
      const said = plain(post(slug).body.flatMap(blockStrings).find((s) => /the legal taxi fare is/.test(s))!)
      const by = fares(area, 'one_way', 2)[0] - law(area, 2)
      expect(said, slug).toContain(by === 0 ? 'the legal taxi fare is the same price as our ride' : `the legal taxi fare is $${Math.abs(by)} ${by > 0 ? 'less' : 'more'} than our ride`)
    }
  })

  test('between areas and by the hour, in the guide to getting around', () => {
    const t = table('getting-around-nassau', /between areas/)
    const key = (words: string) => (/downtown/i.test(words) ? 'downtown' : /cruise port/i.test(words) ? 'cruise-port' : /Cable Beach/.test(words) ? 'cable-beach' : 'paradise-island')
    // Typed again from the same table of the law (S.I. No. 14 of 2024), by its zones' own names: a slip in either copy shows.
    const LAW: Record<string, number> = { 'cable-beach/downtown': 20, 'cable-beach/paradise-island': 26, 'cable-beach/cruise-port': 20, 'downtown/paradise-island': 14, 'cruise-port/downtown': 12, 'cruise-port/paradise-island': 14 }
    expect(t.rows).toHaveLength(Object.keys(LAW).length)
    for (const [between, fare] of t.rows) {
      const [a, b] = between.split(' and ').map(key).sort()
      expect(fare, between).toBe(`US$${LAW[`${a}/${b}`]}${[a, b].includes('paradise-island') ? ', plus the toll' : ''}`)
      expect(taxiBetween(a, b)).toBe(taxiBetween(b, a))
    }
    const words = post('getting-around-nassau').body.flatMap(blockStrings).join(' ')
    const four = (first: number, half: number) => asUsd(Math.round((first + 6 * half) * 100) / 100)
    expect(words).toContain(`${four(60.5, 29.7)} for four hours`)
    expect(words).toContain(`comes to ${four(77, 38.5)}`)
  })
})

describe('the timing tables in the guide to the cruise port', () => {
  const minutes = (s: string) => { const m = /^(\d+):(\d\d) (AM|PM)$/.exec(s)!; return (Number(m[1]) % 12 + (m[3] === 'PM' ? 12 : 0)) * 60 + Number(m[2]) }
  const drive = ZONES[`${HOME_AIRPORT}:cruise-port`].driveMaxMin

  test('joining a ship: an hour on board, half an hour at the port, the longest drive, an hour and a half off the plane', () => {
    const t = table('nassau-airport-to-cruise-port', /^The latest you should land/)
    for (const [sails, onBoard, leave, land] of t.rows) {
      expect(minutes(sails) - minutes(onBoard), sails).toBe(60)
      expect(minutes(onBoard) - minutes(leave), sails).toBe(30 + drive)
      expect(minutes(leave) - minutes(land), sails).toBe(90)
    }
    const words = post('nassau-airport-to-cruise-port').body.flatMap(blockStrings).join(' ')
    expect(words).toContain(`30 minutes from the port gate to the ship, ${drive} for the drive, and an hour and a half from landing to the curb`)
  })

  test('flying after a cruise: the flight is never sooner than the pickup checkout suggests', () => {
    const lead = zonePickupLeadMin(`${HOME_AIRPORT}:cruise-port`)
    const t = table('nassau-airport-to-cruise-port', /^The earliest US flight/)
    for (const [pickup, airport, flight] of t.rows) {
      expect(minutes(flight) - minutes(pickup), pickup).toBe(lead)
      expect(minutes(flight) - minutes(airport), pickup).toBe(AIRPORT_TIME_MIN)
      expect(minutes(airport) - minutes(pickup), pickup).toBeGreaterThanOrEqual(drive)
    }
  })
})

describe('the helpers and the cards', () => {
  test('the helpers read the card', () => {
    for (const area of AREAS) for (const trip of ['one_way', 'round_trip'] as const) for (let n = 1; n <= MAX_TRANSFER_PASSENGERS; n++) {
      expect(blogRide(area, trip, n), `${area} ${trip} ${n}`).toBe(printed(fares(area, trip, n)))
      expect(blogRideLowest(area, trip, n)).toBe(fares(area, trip, n)[0])
    }
    for (const trip of ['one_way', 'round_trip'] as const) expect(blogRideCheapest(trip)).toBe(`$${Math.min(...DESTINATIONS.map((d) => getTransferPrice(d.id, trip)!))}`)
    expect(blogRideExtra()).toBe(extraGuest.min === extraGuest.max ? `$${extraGuest.min}` : `$${extraGuest.min} to $${extraGuest.max}`)
    expect([usd(44), usd(4.4)]).toEqual(['US$44', 'US$4.40'])
    for (const a of AREAS) for (const n of [1, 2, 4, 7]) expect(taxiFromAirport(a, n), `${a} ${n}`).toBe(law(a, n))
    expect(taxiByTheHour(1, 'upToFive')).toBe(60.5)
  })

  test('an area or a pair that is not on record fails the build, and never prints a wrong price', () => {
    expect(() => blogRide('atlantis')).toThrow(/sells none/)
    expect(() => blogRide('')).toThrow()
    expect(() => taxiFromAirport('eleuthera')).toThrow()
    expect(() => taxiBetween('downtown', 'south-ocean')).toThrow()
  })

  test('a guide\'s ride card books a ride on the card, to the area the guide opens on', () => {
    expect(Object.keys(BLOG_ROUTE_CARDS)).toEqual(['nassau-airport-to-atlantis-paradise-island', 'nassau-airport-to-baha-mar-cable-beach', 'nassau-airport-to-cruise-port'])
    for (const [slug, id] of Object.entries(BLOG_ROUTE_CARDS)) {
      const dest = DESTINATIONS.find((d) => d.id === id)
      expect(dest, `${slug}: ${id}`).toBeDefined()
      const first = post(slug).body.find((b) => b.type === 'p')
      const text = first?.type === 'p' ? first.text : ''
      expect(text, `${slug} opens on the airport its card rides from`).toContain(`(${dest!.airport})`)
      expect(text, `${slug} opens on its card's area`).toContain(`(/transfers/to/${dest!.area})`)
      expect(text, `${slug} opens on its card's fare`).toContain(`$${getTransferPrice(id, 'one_way')} one way`)
    }
  })
})
