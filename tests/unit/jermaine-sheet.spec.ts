import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { experiences, getSlug, tourOperatorCost, tourPrice, zonesSold, mobileVideo, mobileHevcVideo, videoPoster, cardVideo } from '@/lib/experiences'
import { CATALOG } from '@/lib/catalogue'
import { cardOf, kindOf } from '@/lib/tour-rates'
import { DESTINATIONS, INCLUDED_PASSENGERS, MAX_TRANSFER_PASSENGERS, ZONES, aliasOf, driverCost, getTransferPrice, searchDestinations } from '@/lib/airport-transfers'
import { BAG_FEES, TRANSFER_FAQS } from '@/lib/airport-transfers-content'
import { AIRPORTS, AIRPORT_CODES } from '@/lib/airports'
import { TOUR_ZONES, TOUR_ZONE_OF_AREA } from '@/lib/tour-zones'
import { SITE_HOST } from '@/lib/region'
import planFile from '../../docs/partners/jermaine-catalogue-plan.json'
import copy from '../../docs/partners/jermaine-catalogue-copy.json'
import site from '../../docs/partners/jermaine-site.json'
import fares from '../../docs/partners/nassau-fares.json'
import hotels from '../../docs/partners/nassau-hotels.json'
import rideCard from '../../lib/ride-card.json'
import partnerMedia from '../../lib/partner-media.json'
import partnerStatus from '../../lib/partner-status.json'

/**
 * The catalogue and the fare card agree with our partner's own page (Jermaine's Taxi & Tours, read Dec 20 2026,
 * docs/partners/jermaine-site.json) and with the government's taxi fares (S.I. 14 of 2024, docs/partners/
 * nassau-fares.json `law`), which his page says his own follow.
 *
 * Every tour is one he offers, at a price worked from his: $30 a person for five or more on the sightseeing tour, and
 * $50 an hour for a car or small van. Every ride area carries his fare where he quotes one today, and the government's
 * where his page shows only its 2004 table. Both are samples until he confirms them (lib/partner-status.json; a deploy
 * is refused until then). When he does, change docs/partners/jermaine-catalogue-plan.json and nassau-fares.json, run
 * scripts/build-tour-catalogue.mts and scripts/build-ride-card.mts, and change this test with them.
 */
const ZONE = 'nassau' as const

interface PlanTour {
  id: number; url: string; name: string; zone: string; mode: string; rateUsd: number; tierMax: number; extraPerPerson: number; priceText: string; basis: string
  /** With the photographs and films (public/media/partners): the tour's picture, its crop, its circle's picture and its clip. */
  photo?: string; photoPosition?: string; storyPhoto?: string; storyPosition?: string; video?: string; videoWhy?: string
}
const plan = planFile as unknown as { tours: PlanTour[] }
const planOf = (id: number) => plan.tours.find((t) => t.id === id)!
const copyOf = (id: number) => copy.tours.find((t) => t.id === id)!
const tour = (id: number) => experiences.find((e) => e.id === id)!
const PER_HEAD = site.tours.perPerson
const PER_HOUR = site.rides.hourly.perHour
/** His hours, rounded up to the hour the way the catalogue states them: "up to 4 to 5" is 5. */
const hoursOf = (kind: string) => Math.max(...Array.from(site.tours.kinds.find((k) => k.name === kind)!.hours.matchAll(/\d+/g), (m) => Number(m[0])))

describe('every tour is the one of his it says it is', () => {
  it('4 tours, ids 201 to 204: both of the tours on his page, his car by the hour, and the ride to the dolphins his page suggests', () => {
    expect(experiences.map((e) => e.id)).toEqual([201, 202, 203, 204])
    expect(plan.tours.map((t) => t.id)).toEqual([201, 202, 203, 204])
    expect(copy.tours.map((t) => t.id)).toEqual([201, 202, 203, 204])
    // Owner, Dec 20 2026: the dolphins as a drop-off and a pickup, two of his hours ("Drop-off and pickup, $120").
    expect(planOf(204).name).toBe('A journey to the dolphin sanctuary')
    expect([planOf(204).rateUsd, planOf(204).tierMax]).toEqual([100, 7])
    for (const k of site.tours.kinds) expect(plan.tours.some((t) => t.name === k.name), k.name).toBe(true)
    expect(planOf(203).name).toBe('Car or small van by the hour')
    for (const t of plan.tours) {
      const page = t.url.replace(/^https:\/\/www\.jermainestaxiandtours\.com/, '')
      expect(site.pages, t.url).toContain(page)
      expect(copyOf(t.id).url, `copy for ${t.id}`).toBe(t.url)
    }
    expect(planOf(203).url.endsWith(site.rides.hourly.page)).toBe(true)
  })

  it('the figures he publishes, as read', () => {
    expect(site.tours.text).toContain(`$${PER_HEAD}.00 per person for ${site.tours.fromPartyOf} or more customers`)
    expect([PER_HEAD, site.tours.fromPartyOf]).toEqual([30, 5])
    expect(site.rides.hourly.text).toContain(`about $${PER_HOUR} per hour`)
    expect(PER_HOUR).toBe(50)
  })

  it('the sightseeing tour: the price of his smallest party, five, for one to five, and his $30 for each guest after', () => {
    const rate = PER_HEAD * site.tours.fromPartyOf
    expect(planOf(201)).toMatchObject({ rateUsd: rate, tierMax: site.tours.fromPartyOf, extraPerPerson: PER_HEAD })
    // So a party he prices (five or more) pays him exactly what his page says, and a smaller one never less than five.
    for (let n = 1; n <= 12; n++) expect(tourOperatorCost(tour(201).pricing, n, ZONE), `${n} guests`).toBe(PER_HEAD * Math.max(n, site.tours.fromPartyOf))
  })

  it('the longer tour and the driver by the hour: his hourly rate for their hours, for a van of up to seven', () => {
    expect(planOf(202)).toMatchObject({ rateUsd: PER_HOUR * hoursOf('Combination tour'), tierMax: 7, extraPerPerson: PER_HEAD })
    expect(planOf(203)).toMatchObject({ rateUsd: PER_HOUR * 4, tierMax: 7, extraPerPerson: PER_HEAD })
    // The van the rides fill is the van the tours do.
    expect(MAX_TRANSFER_PASSENGERS).toBe(7)
    for (const id of [202, 203]) {
      const { rateUsd } = planOf(id)
      for (let n = 1; n <= 12; n++) expect(tourOperatorCost(tour(id).pricing, n, ZONE), `${id}, ${n} guests`).toBe(rateUsd + PER_HEAD * Math.max(0, n - 7))
    }
  })

  it('each card on the site is the plan\'s, priced for the party in the one region he picks up in', () => {
    expect([...TOUR_ZONES]).toEqual([ZONE])
    for (const t of plan.tours) {
      const e = tour(t.id)
      expect([t.mode, t.zone], e.title).toEqual(['group', ZONE])
      expect(e.pricing, e.title).toEqual({ mode: 'group', baseRate: t.rateUsd, tierMax: t.tierMax, extraPerPerson: t.extraPerPerson, zoneRates: { [ZONE]: t.rateUsd } })
      expect(kindOf(cardOf(e)), e.title).toBe('area')
      expect(zonesSold(e.pricing), e.title).toEqual([ZONE])
      // He prices five or more only; whether one or two may book is his question (`questions`), and the card takes them at the price of five.
      expect(e.minGuests, e.title).toBeUndefined()
      expect([t.priceText, t.basis].every((x) => x.length > 20), e.title).toBe(true)
    }
  })

  it("the guest's price is the site's rule on top: 15% after card fees", () => {
    for (const t of plan.tours) {
      expect(tour(t.id).price, t.name).toBe(Math.ceil((t.rateUsd * 1.15 + 0.3) / (1 - 0.037)))
      for (let n = 2; n <= 12; n++) expect(tourPrice(tour(t.id).pricing, n, ZONE)).toBeLessThanOrEqual(tourPrice(tour(t.id).pricing, 1, ZONE) * n)
    }
    expect(experiences.map((e) => e.price)).toEqual([180, 299, 240, 120])
  })

  it('the duration is his, rounded up to the hour; the driver\'s is the hours its price buys', () => {
    expect(tour(201).duration).toBe(`${hoursOf('Regular sightseeing tour')} hrs`)
    expect(tour(202).duration).toBe(`${hoursOf('Combination tour')} hrs`)
    expect(tour(203).duration).toBe(`${planOf(203).rateUsd / PER_HOUR} hrs`)
    // The ride to the dolphins buys two of his hours, there and back; its length is the guests' outing, the most of
    // Blue Lagoon Island's four to six hours with the boat as Dolphin Encounters' own FAQ gives them.
    expect(planOf(204).rateUsd / PER_HOUR).toBe(2)
    expect(tour(204).duration).toBe('6 hrs')
    expect(experiences.map((e) => e.duration)).toEqual(['2 hrs', '5 hrs', '4 hrs', '6 hrs'])
  })

  it('bags are as his page gives them: two carry-on pieces each, then a fee a piece and for a golf bag', () => {
    // lib/airport-transfers-content BAG_FEES is typed (the record names him and that file ships to the browser): held here.
    expect(site.rides.luggage).toMatchObject({ included: '2 carry-on pieces per passenger', eachExtraPiece: BAG_FEES.eachExtraPiece, golfBag: BAG_FEES.golfBag })
    expect(BAG_FEES.includedPieces).toBe(2)
    expect(TRANSFER_FAQS.find((f) => /luggage/i.test(f.q))!.a).toContain('Two carry-on pieces per guest are included.')
  })

  it('Lucaya National Park is asked of him, not sold: his home page names it only as a place to go, on Grand Bahama', () => {
    // The owner, Dec 20 2026: leave it off until he confirms it and its price.
    expect(site.questions.some((q) => /Lucaya National Park/.test(q) && /Grand Bahama/.test(q) && /does not sell Lucaya/.test(q))).toBe(true)
    for (const e of experiences) expect(`${e.title} ${e.description}`, e.title).not.toMatch(/Lucaya|Grand Bahama/i)
  })
})

describe('our own words for each tour', () => {
  const wordsOf = (id: number) => {
    const e = tour(id)
    return [e.title, e.seoTitle ?? '', e.seoLead ?? '', e.description, e.about ?? '', ...e.tags, ...(e.highlights ?? []), ...(e.included ?? []), ...(e.notIncluded ?? []), ...(e.bring ?? []), ...(e.additionalInfo ?? []), e.fromHotel ?? '', e.fitness ?? '', e.meetingPoint ?? ''].join(' ')
  }

  it('lib/catalogue.ts is what the script writes from the copy file: nothing in it edited by hand', () => {
    for (const c of copy.tours) {
      const e = CATALOG.find((x) => x.id === c.id)!
      const shared = (line: string) => (line === '@cruise' ? copy.common.cruise : line)
      expect(e, c.title).toMatchObject({
        title: c.title, destination: c.destination, parish: c.province, seoTitle: c.seoTitle, seoLead: c.seoLead, category: c.category, emoji: c.emoji, duration: c.duration,
        description: c.description, tags: c.tags, highlights: c.highlights, about: c.about, included: c.included, notIncluded: c.notIncluded, bring: c.bring,
        additionalInfo: c.additionalInfo.map(shared), kind: 'single', rating: 0, reviews: 0,
        // A tour's own pickup lines where it has them (the ride to the dolphins), else the shared ones.
        fromHotel: (c as { fromHotel?: string }).fromHotel ?? copy.common.fromHotel, meetingPoint: (c as { meetingPoint?: string }).meetingPoint ?? copy.common.meetingPoint,
      })
      expect(e.fitness, c.title).toBe((c as { fitness?: string }).fitness)
    }
  })

  it('titles and addresses are unique and plain', () => {
    const slugs = experiences.map(getSlug)
    expect(new Set(slugs).size).toBe(experiences.length)
    for (const s of slugs) expect(s, s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })

  it('never his sentences, never his name or number, no dash as punctuation, no tour called shared, and a driver, not a guide', () => {
    for (const { id, title } of experiences) {
      const words = wordsOf(id)
      expect(words, title).not.toMatch(/\bjermaine/i)
      expect(words, title).not.toContain(site.business.phone.replace('+1 ', ''))
      expect(words, title).not.toMatch(/[—–]/)
      expect(words, title).not.toMatch(/\bshared\b|other guests/i)
      expect(words, title).not.toMatch(/\bguides?\b/i)
      for (const s of `${site.tours.text} ${site.rides.text}`.split(/(?<=[.!?])\s+/).filter((x) => x.length > 25)) expect(words, title).not.toContain(s)
    }
  })

  it('every tour picks up at hotels, the airport and the cruise port, and says what a cruise guest should send', () => {
    // But the ride to the dolphins, which starts at a hotel or villa: Dolphin Encounters asks cruise guests to book
    // through their ship (its own FAQ, read Dec 20 2026), and the page says so.
    expect(tour(204).fromHotel).toBe('Pickup at hotels and villas in Nassau, on Cable Beach and on Paradise Island.')
    expect(tour(204).additionalInfo?.join(' ')).toMatch(/book through their ship, so this ride starts at a hotel or villa/)
    for (const e of experiences.filter((x) => x.id !== 204)) {
      expect(e.fromHotel, e.title).toContain(`at ${AIRPORTS.NAS.short} (NAS)`)
      expect(e.fromHotel, e.title).toContain('at the Nassau Cruise Port')
      expect(e.additionalInfo?.join(' '), e.title).toMatch(/all-aboard time/)
    }
  })

  it('the questions for him are not answered by the copy: no entry or lunch included, nothing on board, no seat, no sign', () => {
    for (const e of experiences) {
      expect((e.included ?? []).join(' '), e.title).not.toMatch(/entry|ticket|admission|lunch|food|drink/i)
      expect(wordsOf(e.id), e.title).not.toMatch(/wi-?fi|air[- ]?condition|bottled|free water|child seat|car seat|booster|sign with/i)
    }
    expect(tour(202).notIncluded!.join(' ')).toMatch(/Entry to Ardastra Gardens[\s\S]*Lunch at the Fish Fry/)
    expect(tour(201).notIncluded!.join(' ')).toMatch(/Entry fees/)
  })

  it('what is true of the sights: Fort Fincastle only as closed, no show time typed, and not his old one', () => {
    for (const e of experiences) {
      const words = wordsOf(e.id)
      for (const s of words.split(/(?<=[.!?])\s+/).filter((x) => /Fincastle|water tower/i.test(x))) expect(s, e.title).toMatch(/closed for rebuilding/)
      // His page gives the flamingos 10:30; the gardens set their own times, and change them.
      expect(words, e.title).not.toMatch(/\b\d{1,2}[:.]\d{2}\b/)
    }
    expect(wordsOf(202)).toMatch(/gardens set the show times/)
  })
})

/**
 * The photographs and films. Red until they arrive: lib/partner-media.json still lists the sister site's, the plan names
 * no photo, and public/media is empty. The shape is the one every file is recorded in (lib/partner-media.json `note`).
 */
interface Media {
  file: string; owner: string; licence: string; licenceNote?: string; source: string; width?: number; height?: number; shows?: string; use?: string
  tourPlanId?: number; shortOf?: number; hero?: boolean; stretch?: { from: number; to: number }; frameAt?: number; sources?: unknown[]
}
const media = (partnerMedia as unknown as { files: Media[] }).files
const listed = new Map(media.map((f) => [f.file, f]))
const POSITION = /^(100|[1-9]?\d)% (100|[1-9]?\d)%$/

describe("each tour's pictures and clip, chosen for it (with the photographs)", () => {
  it('its card photo: in the plan, on disk, listed for this tour, large enough, and no banner', () => {
    for (const t of plan.tours) {
      const e = tour(t.id)
      expect(t.photo, `${e.title}: the plan names no photo`).toBeTruthy()
      expect(e.image.endsWith(`/${t.photo}`), `${e.title}: ${e.image}`).toBe(true)
      expect(e.image, e.title).toMatch(/^\/media\/partners\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/)
      const m = listed.get(e.image)
      expect(m?.tourPlanId, `${e.title}: ${e.image}`).toBe(t.id)
      expect(existsSync(join('public', e.image)), e.image).toBe(true)
      // Drawn up to 1.6 wide per tall, and a portrait on a phone: a banner would keep a sliver of it.
      expect(m!.width! / m!.height!, `${e.title}: ${e.image} is a banner`).toBeLessThanOrEqual(1.95)
      expect(m!.width!, `${e.title}: ${e.image}`).toBeGreaterThanOrEqual(1600)
      expect(t.photoPosition, e.title).toMatch(POSITION)
      expect(e.imagePosition, e.title).toBe(t.photoPosition === '50% 50%' ? undefined : t.photoPosition)
    }
    const sources = plan.tours.map((t) => listed.get(tour(t.id).image)!.source)
    expect(new Set(sources).size, 'two tours open on the same photograph').toBe(sources.length)
  })

  it('its circle\'s photo: another of its own, listed for it', () => {
    for (const t of plan.tours) {
      const e = tour(t.id)
      expect(t.storyPhoto, `${e.title}: the plan names no story photo`).toBeTruthy()
      expect(e.storyImage?.endsWith(`/${t.storyPhoto}`), e.title).toBe(true)
      expect(e.storyImage, e.title).not.toBe(e.image)
      expect(listed.get(e.storyImage!)?.tourPlanId, e.title).toBe(t.id)
      expect(existsSync(join('public', e.storyImage!)), e.storyImage).toBe(true)
    }
  })

  it('its clip: one take of real footage, four files listed for this tour, six to twelve seconds', () => {
    // The ride to the dolphins (204) since Dec 20 2026: Blue Lagoon Island's dolphins, from a guest's film.
    expect(planOf(204).video).toBe('/media/partners/jenni-ramsey/shorts/dolphin-leaps-blue-lagoon-island.mp4')
    for (const t of plan.tours) {
      const e = tour(t.id)
      expect(e.video, `${e.title}: no clip`).toMatch(/^\/media\/partners\/[a-z0-9-]+\/shorts\/[a-z0-9-]+\.mp4$/)
      expect(t.video, e.title).toBe(e.video)
      expect(t.videoWhy, e.title).toBeTruthy()
      expect([e.youtubeId, e.youtubeStart, e.youtubeEnd], e.title).toEqual([undefined, undefined, undefined])
      const files = [mobileVideo(e.video), mobileHevcVideo(e.video), videoPoster(e.video), cardVideo(e.video)]
      for (const f of files) {
        expect(existsSync(join('public', f)), f).toBe(true)
        expect(listed.get(f)?.shortOf, f).toBe(t.id)
        expect(listed.get(f)?.source, f).toBe(listed.get(files[0])!.source)
      }
      // One continuous stretch of one film: a clip is never a photo with a zoom.
      const { stretch } = listed.get(files[0])!
      expect(stretch, `${e.title}: no stretch recorded`).toBeDefined()
      expect(stretch!.to - stretch!.from, e.title).toBeGreaterThanOrEqual(6)
      expect(stretch!.to - stretch!.from, e.title).toBeLessThanOrEqual(12)
    }
  })

  it('no source film plays in two tours, nor in a tour and the home hero', () => {
    const byFilm = new Map<string, Set<string>>()
    const add = (film: string, where: string) => byFilm.set(film, (byFilm.get(film) ?? new Set()).add(where))
    for (const f of media) if (f.shortOf) add(f.source, `tour ${f.shortOf}`)
    for (const f of media.filter((x) => x.hero)) for (const id of JSON.stringify(f.sources ?? []).match(/\d{4,}/g) ?? []) add(`pixabay ${id}`, 'the hero')
    for (const f of media.filter((x) => x.shortOf && /pixabay\.com/.test(x.source))) add(`pixabay ${/(\d{4,})\/?$/.exec(f.source)?.[1]}`, `tour ${f.shortOf}`)
    expect(byFilm.size).toBeGreaterThanOrEqual(3)
    byFilm.forEach((where, film) => expect(where.size, `${film}: ${Array.from(where).join(', ')}`).toBe(1))
  })

  it('every file under public/media/partners is on record with who owns it, and every one on record is there', () => {
    const dir = join('public', 'media', 'partners')
    const onDisk: string[] = []
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (!n.startsWith('.')) onDisk.push('/' + p.split('/').slice(1).join('/'))
      }
    }
    expect(existsSync(dir), dir).toBe(true)
    walk(dir)
    expect(media.map((f) => f.file).sort()).toEqual([...onDisk].sort())
    for (const m of media) {
      expect([m.owner, m.source, m.shows, m.licenceNote].every((x) => typeof x === 'string' && x.length > 3), m.file).toBe(true)
      if (m.file.startsWith('/media/partners/email/')) {
        // An email's cut of one of these photos: from a listed one, and never freer than it.
        const from = media.find((f) => f.file === m.source)
        expect(from, `${m.file} <- ${m.source}`).toBeTruthy()
        expect([m.licence, m.owner], m.file).toEqual([from!.licence, from!.owner])
        continue
      }
      expect(m.source, m.file).toMatch(/^https:\/\//)
      // No picture or film of a sister site's partners.
      expect(m.file, m.file).not.toMatch(/lasanc|adobe-stock|blue-collar-traveler|wander-world-journeys|runners/)
      if (/youtube\.com|youtu\.be/.test(m.source)) {
        // Used on the owner's word while the channel is asked: the deploy guard holds it until the permission is recorded.
        expect(m.stretch ?? m.frameAt, m.file).toBeDefined()
        if (m.licence !== 'granted') expect([m.licence, /permissions? after/.test(m.licenceNote!)], m.file).toEqual(['pending', true])
      } else expect(m.licence, m.file).toBe('granted')
    }
  })
})

describe('the fare card is his, and the government\'s where his page has not moved on', () => {
  /**
   * The government's fares from the airport (LPIA's row of the Second Schedule, S.I. 14 of 2024, made March 18 2024), read
   * from the gazette a second time here. Each covers two passengers; each one after is $4.40.
   */
  const LAW: Record<string, number> = { 'paradise-island': 44, 'cable-beach': 29, downtown: 36, 'cruise-port': 39, 'lyford-cay': 29, 'south-ocean': 35, montagu: 47 }
  const area = (key: string) => fares.areas.find((a) => a.key === key)!

  it('the law, as the gazette has it, and his 2004 chart, as his page has it', () => {
    expect(Object.fromEntries(fares.areas.map((a) => [a.key, a.lawFirstTwo]))).toEqual(LAW)
    expect([fares.law.eachExtra, fares.includedPassengers]).toEqual([4.4, 2])
    const chart = site.rides.chart.fromAirport as Record<string, number>
    expect(Object.fromEntries(fares.areas.map((a) => [a.key, a.chart2004]))).toEqual({
      'paradise-island': chart['Paradise Island'], 'cable-beach': chart['Cable Beach'], downtown: chart.Downtown, 'cruise-port': chart['Prince George Dock'],
      'lyford-cay': chart['Lyford Cay'], 'south-ocean': chart['South Ocean Beach'], montagu: chart['Montague Shores'],
    })
  })

  it('seven areas, the seven places on his chart: his fare in the two he quotes today, the law\'s in the other five', () => {
    expect(fares.areas).toHaveLength(Object.keys(site.rides.chart.fromAirport).length)
    expect(fares.areas.filter((a) => a.basis === 'jermaine').map((a) => a.key)).toEqual(['paradise-island', 'cable-beach'])
    for (const q of site.rides.quoted) {
      const a = area(q.to === 'Cable Beach' ? 'cable-beach' : 'paradise-island')
      expect([a.firstTwo, a.bridgeToll, a.eachExtra], q.to).toEqual([q.firstTwo, q.bridgeToll, q.eachExtra])
    }
    for (const a of fares.areas.filter((x) => x.basis === 'law')) expect([a.firstTwo, a.bridgeToll, a.eachExtra], a.key).toEqual([LAW[a.key], 0, fares.law.eachExtra])
  })

  it('the card carries them: one airport, two passengers in each fare, the toll inside it, and so much for each after', () => {
    expect([...AIRPORT_CODES]).toEqual([fares.airport.code])
    expect(AIRPORTS.NAS.name).toBe(fares.airport.name)
    expect(INCLUDED_PASSENGERS).toBe(fares.includedPassengers)
    expect(Object.keys(ZONES)).toEqual(fares.areas.map((a) => `NAS:${a.key}`))
    for (const a of fares.areas) {
      const z = ZONES[`NAS:${a.key}`]
      expect([z.label, z.baseRate, z.extraPerPerson], a.key).toEqual([a.label, a.firstTwo + a.bridgeToll, a.eachExtra])
      expect(TOUR_ZONE_OF_AREA[a.key], `${a.key} is in the tour region`).toBe(ZONE)
      for (const d of DESTINATIONS.filter((x) => x.area === a.key)) {
        for (let n = 1; n <= MAX_TRANSFER_PASSENGERS; n++) {
          const leg = Math.round((a.firstTwo + a.bridgeToll + a.eachExtra * Math.max(0, n - 2)) * 100) / 100
          expect(driverCost(d.id, 'one_way', n), `${d.id}, ${n}`).toBe(leg)
          // He quotes each direction and no price for the two together: a round trip is both.
          expect(driverCost(d.id, 'round_trip', n), `${d.id}, ${n}, both ways`).toBe(Math.round(leg * 200) / 100)
        }
      }
    }
  })

  it('his own two worked examples, added up as his rates add up', () => {
    // Four passengers to Atlantis and to Cable Beach. His page prints $62 and $34, $4 more than his rates come to (asked: `questions`).
    const [atlantis, cableBeach] = site.rides.quoted
    expect(driverCost('atlantis-the-royal', 'one_way', 4)).toBe(atlantis.workedExample.addsUpTo)
    expect(driverCost('grand-hyatt-baha-mar', 'one_way', 4)).toBe(cableBeach.workedExample.addsUpTo)
    expect([atlantis.workedExample.addsUpTo, cableBeach.workedExample.addsUpTo]).toEqual([58, 30])
    // The guest's: ($58 x 1.15 + $0.30) / 0.963 = 69.57, $70; ($30 x 1.15 + $0.30) / 0.963 = 36.14, $37.
    expect(getTransferPrice('atlantis-the-royal', 'one_way', 4)).toBe(70)
    expect(getTransferPrice('grand-hyatt-baha-mar', 'one_way', 4)).toBe(37)
  })

  it('every hotel on the list is on the card, in its area, and nothing else is but each area\'s "Other hotel or villa"', () => {
    const rows = DESTINATIONS.filter((d) => d.hotelId)
    expect(rows.map((d) => d.hotelId).sort()).toEqual(hotels.hotels.map((h) => h.id).sort())
    for (const h of hotels.hotels) {
      const d = DESTINATIONS.find((x) => x.hotelId === h.id)!
      expect([d.name, d.area, d.airport], h.id).toEqual([h.name, h.area, 'NAS'])
    }
    // The cruise port is one place, so it has no such row.
    expect(DESTINATIONS.filter((d) => !d.hotelId).map((d) => d.id).sort()).toEqual(fares.areas.filter((a) => a.key !== 'cruise-port').map((a) => `${a.key}-other`).sort())
    // A hotel set aside, with its reason, is not on the card under any name.
    for (const name of Object.keys(hotels.leftOut)) expect(DESTINATIONS.some((d) => d.name === name || aliasOf(d) === name), name).toBe(false)
  })

  it('a hotel\'s former name finds it, and only it', () => {
    const former = hotels.hotels.filter((h): h is typeof h & { formerly: string } => 'formerly' in h && !!h.formerly)
    expect(former.length).toBeGreaterThan(4)
    for (const h of former) {
      expect(aliasOf(DESTINATIONS.find((d) => d.hotelId === h.id)!), h.id).toBeTruthy()
      expect(searchDestinations(h.formerly).filter((d) => d.hotelId).map((d) => d.hotelId), h.formerly).toEqual([h.id])
    }
  })
})

describe('samples until he agrees, and no deploy before he does', () => {
  it('both cards name him and say which they are, and the ride card marks every fare as an estimate while they are', () => {
    for (const [name, card] of Object.entries(partnerStatus.rates)) {
      expect(card.partner, name).toBe("Jermaine's Taxi & Tours")
      expect(['sample', 'agreed'], name).toContain(card.state)
    }
    const sample = partnerStatus.rates.rides.state !== 'agreed'
    expect(rideCard.sample).toBe(sample)
    for (const d of DESTINATIONS) expect(!!d.estimated, d.id).toBe(sample)
  })

  it('the deploy guard refuses while either card is a sample, and while the domain is not ours', () => {
    expect(partnerStatus.domain.host).toBe(SITE_HOST)
    const guard = spawnSync(process.execPath, ['scripts/check-partner-media.mjs'], { env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', PARTNER_CHECK: 'strict' }, encoding: 'utf8' })
    const said = `${guard.stdout}${guard.stderr}`
    const held = Object.entries(partnerStatus.rates).filter(([, c]) => c.state !== 'agreed').map(([name]) => name)
    const pending = media.some((m) => m.licence !== 'granted')
    if (held.length || pending || !partnerStatus.domain.confirmed) expect(guard.status, said).toBe(1)
    for (const name of held) expect(said).toContain(`The ${name} rate card still has sample prices`)
    // lib/region SITE_HOST and the status file both promise it: a site on a domain nobody has bought sends every sign-in
    // and every email address nowhere.
    if (!partnerStatus.domain.confirmed) expect(said).toContain(partnerStatus.domain.host)
  })
})
