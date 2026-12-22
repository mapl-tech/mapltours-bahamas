import { describe, test, expect } from 'vitest'
import {
  DESTINATIONS,
  ZONES,
  INCLUDED_PASSENGERS,
  isHotelRow,
  searchDestinations,
  getTransferPrice,
  type TransferAirport,
  type TransferZone,
} from '../../lib/airport-transfers'
import { AIRPORT_CODES } from '../../lib/airports'
import card from '../../lib/ride-card.json'
import partnerStatus from '../../lib/partner-status.json'
import fares from '../../docs/partners/nassau-fares.json'

/**
 * The destination table sells real rides, so the two things that would hurt
 * are a duplicate id (a quote pointing at the wrong hotel) and a rate below
 * what the driver charges for that area (a booking taken at a loss). Neither
 * is visible by reading the card (lib/ride-card.json, built by
 * scripts/build-ride-card.mts from our partner's fares and the hotels in each
 * area: 46 rows), so they are asserted here.
 */

const byZone = (z: TransferZone) => DESTINATIONS.filter((d) => d.zone === z)
const zones = Object.keys(ZONES) as TransferZone[]
/** The areas with an "Other hotel or villa" row: every one but the cruise port, which is a pier. */
const AREAS_WITH_OTHER = ['paradise-island', 'cable-beach', 'downtown', 'lyford-cay', 'south-ocean', 'montagu']

describe('the table itself', () => {
  test('ids are unique', () => {
    const ids = DESTINATIONS.map((d) => d.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('no two entries are the same place twice', () => {
    // Ids being unique is not enough: hotel lists spell resorts in several
    // ways, so the same hotel can arrive twice under two ids and appear twice
    // in the dropdown. Compare the names with the chrome that varies between
    // listings removed ("Hotel", "Resort & Spa", "All Inclusive") while keeping
    // the words that tell two of one brand apart (the five hotels of Atlantis
    // are five buildings, not one).
    const chrome = new Set([
      'hotel', 'hotels', 'resort', 'resorts', 'spa', 'the', 'a', 'and', 'all',
      'inclusive', 'adults', 'only', 'by', 'at', 'bahamas', 'nassau', 'ltd', 'luxury', 'club', 'inn', 'suites',
    ])
    const key = (name: string) =>
      name
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/\(.*?\)/g, ' ')
        .split(/[^a-z0-9]+/)
        .filter((w) => w && !chrome.has(w))
        .sort()
        .join(' ')

    const seen = new Map<string, string>()
    for (const d of DESTINATIONS) {
      const k = key(d.name)
      expect(k, `${d.name} is nothing but filler`).not.toBe('')
      expect(seen.has(k), `${d.name} duplicates ${seen.get(k)}`).toBe(false)
      seen.set(k, d.name)
    }
  })

  test('39 hotels, the cruise port and an "Other hotel or villa" row for each area but the port', () => {
    expect(DESTINATIONS).toHaveLength(46)
    expect(DESTINATIONS.filter(isHotelRow)).toHaveLength(39)
    expect(DESTINATIONS.filter((d) => d.hotelId && !isHotelRow(d)).map((d) => d.id)).toEqual(['nassau-cruise-port'])
    expect(DESTINATIONS.filter((d) => !d.hotelId).map((d) => d.id)).toEqual(AREAS_WITH_OTHER.map((a) => `${a}-other`))
    // By hand: 12 on Paradise Island, 9 at Cable Beach, 7 downtown, the port, 6 in the west, Albany, 4 at Montagu.
    expect(Object.fromEntries(zones.map((z) => [z, byZone(z).filter((d) => d.hotelId).length]))).toEqual({
      'NAS:paradise-island': 12, 'NAS:cable-beach': 9, 'NAS:downtown': 7, 'NAS:cruise-port': 1, 'NAS:lyford-cay': 6, 'NAS:south-ocean': 1, 'NAS:montagu': 4,
    })
  })

  test('every destination has a zone the table knows, and its airport, area and island are the zone\'s', () => {
    for (const d of DESTINATIONS) {
      expect(ZONES[d.zone], d.id).toBeTruthy()
      expect(d.airport, d.id).toBe(ZONES[d.zone].airport)
      expect(d.area, d.id).toBe(ZONES[d.zone].area)
      expect(d.zone, d.id).toBe(`${d.airport}:${d.area}`)
      expect(d.parish, d.id).toBe(ZONES[d.zone].province)
      expect(d.parish, d.id).toBe(d.area === 'paradise-island' ? 'Paradise Island' : 'Nassau')
      // One airport, so a hotel's id is the hotel's own, with no airport in it.
      if (d.hotelId) expect(d.id, d.id).toBe(d.hotelId)
      expect(d.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })

  test('every destination prices a real quote', () => {
    for (const d of DESTINATIONS) {
      expect(getTransferPrice(d.id, 'one_way')).toBeGreaterThan(0)
      expect(getTransferPrice(d.id, 'round_trip')).toBeGreaterThan(0)
    }
  })
})

describe('rates make sense against their area', () => {
  test('a row is an estimate exactly while our partner\'s rates are samples', () => {
    // The card's flag and lib/partner-status.json say the same thing, and the
    // deploy guard refuses a build until the partner's rates are agreed.
    expect(card.sample).toBe(partnerStatus.rates.rides.state !== 'agreed')
    for (const d of DESTINATIONS) expect(d.estimated === true, d.id).toBe(card.sample)
    // Dec 20 2026: the fares read on our partner's page, samples until confirmed. Dec 22 2026: agreed as they stand, on
    // the owner's word ("The prices are good"), and the card rebuilt by scripts/build-ride-card.mts.
    expect(partnerStatus.rates.rides.state).toBe('agreed')
    expect(card.sample).toBe(false)
  })

  test('every row costs its area\'s fare: the card prices by area, not by hotel', () => {
    for (const d of DESTINATIONS) {
      expect(d.baseRate, d.id).toBe(ZONES[d.zone].baseRate)
      expect(d.extraPerPerson, d.id).toBe(ZONES[d.zone].extraPerPerson)
    }
  })

  test('the fares are the ones in docs/partners/nassau-fares.json, the bridge toll in the Paradise Island one', () => {
    expect(INCLUDED_PASSENGERS).toBe(fares.includedPassengers)
    expect(fares.areas.map((a) => `NAS:${a.key}`)).toEqual(zones)
    for (const a of fares.areas as Array<{ key: string; label: string; firstTwo: number; bridgeToll?: number; eachExtra: number }>) {
      const z = ZONES[`NAS:${a.key}`]
      expect(z.label, a.key).toBe(a.label)
      expect(z.baseRate, a.key).toBe(a.firstTwo + (a.bridgeToll ?? 0))
      expect(z.extraPerPerson, a.key).toBe(a.eachExtra)
    }
    // Typed by hand from his page and the government's 2024 table, read Dec 20 2026.
    expect(Object.fromEntries(zones.map((z) => [z, [ZONES[z].baseRate, ZONES[z].extraPerPerson]]))).toEqual({
      'NAS:paradise-island': [50, 4], // his $48 for two and the $2 bridge toll
      'NAS:cable-beach': [22, 4], // his $22 for two
      'NAS:downtown': [36, 4.4], 'NAS:cruise-port': [39, 4.4], 'NAS:lyford-cay': [29, 4.4], 'NAS:south-ocean': [35, 4.4], 'NAS:montagu': [47, 4.4],
    })
  })

  test('where his page gives a fare, no ride is paid below it, and elsewhere none is paid below the law\'s fare', () => {
    // Paying him less than he charges is a ride nobody drives; the government's figures are the most a taxi may
    // charge, and his page says his fares follow them.
    for (const a of fares.areas as Array<{ key: string; basis: string; firstTwo: number; lawFirstTwo: number }>) {
      if (a.basis === 'jermaine') continue
      expect(a.firstTwo, a.key).toBe(a.lawFirstTwo)
    }
    expect((fares.areas as Array<{ key: string; basis: string }>).filter((a) => a.basis === 'jermaine').map((a) => a.key)).toEqual(['paradise-island', 'cable-beach'])
  })

  test('every area a guest might stay in has one fallback row, and the cruise port none', () => {
    // The point of the type-ahead: a hotel we have never heard of still gets
    // the right fare through its area.
    for (const z of zones) {
      const others = byZone(z).filter((d) => d.id.endsWith('-other'))
      if (ZONES[z].area === 'cruise-port') { expect(others).toEqual([]); continue }
      expect(others.map((d) => d.id), `zone ${z}`).toEqual([`${ZONES[z].area}-other`])
      expect(others[0].name).toBe(`Other hotel or villa, ${ZONES[z].label}`)
      expect(others[0].hotelId).toBeNull()
      // Last in its area, where it reads as the fallback it is.
      expect(byZone(z)[byZone(z).length - 1]).toBe(others[0])
    }
  })
})

describe('closed and rebuilding properties', () => {
  test('the card carries no reopening label yet', () => {
    expect(DESTINATIONS.filter((d) => d.reopens)).toEqual([])
  })

  test('are listed, findable and quotable like any other (a made-up label on a real row)', () => {
    // Guests book transfers months ahead of a reopening, so a property that
    // is shut today is still the right pickup point for their date. The list
    // neither hides them nor labels them.
    const d = DESTINATIONS.find((x) => x.id === 'british-colonial-nassau')!
    const fare = getTransferPrice(d.id, 'one_way')
    d.reopens = 'Q1 2027'
    try {
      expect(DESTINATIONS.filter((x) => x.reopens)).toEqual([d])
      expect(getTransferPrice(d.id, 'one_way')).toBe(fare)
      expect(fare).toBeGreaterThan(0)
      expect(searchDestinations(d.name).some((r) => r.id === d.id)).toBe(true)
      expect(searchDestinations(d.name, 40, d.airport).some((r) => r.id === d.id)).toBe(true)
    } finally {
      delete d.reopens
    }
  })

  test('a reopening date, where recorded, is readable for the operator', () => {
    for (const d of DESTINATIONS.filter((x) => x.reopens)) {
      expect(d.reopens, `${d.name} has an unreadable reopening label`)
        .toMatch(/^(\d{1,2} \w{3} \d{4}|Q[1-4] \d{4}|\d{4})$/)
    }
  })
})

const ids = (q: string, airport?: TransferAirport) => searchDestinations(q, 50, airport).map((d) => d.id)
const names = (q: string) => searchDestinations(q, 50).map((d) => d.name)
const first = (q: string) => searchDestinations(q, 50)[0]?.name ?? ''
const ATLANTIS = ['atlantis-harborside-resort', 'atlantis-the-coral', 'atlantis-the-cove', 'atlantis-the-reef', 'atlantis-the-royal']

describe('the type-ahead finds what guests actually type', () => {
  test('a partial brand name, with or without its accents', () => {
    expect(ids('grand hyatt')).toEqual(['grand-hyatt-baha-mar'])
    expect(ids('hyatt')).toEqual(['grand-hyatt-baha-mar'])
    expect(ids('marriott')).toEqual(['courtyard-nassau-downtown'])
    expect(ids('courtyard by marriott')).toEqual(['courtyard-nassau-downtown'])
    expect(ids('one and only')).toEqual(['the-ocean-club-four-seasons'])
    expect(ids('graycliff')).toEqual(ids('Gráycliff'))
    expect(ids('graycliff')).toEqual(['graycliff-hotel'])
  })

  test('"atlantis" is five hotels, all of them first, then the rest of Paradise Island', () => {
    for (const q of ['atlantis', 'Atlantis', 'the atlantis hotel', 'atlantis bahamas', 'Atlantis Paradise Island']) {
      expect(ids(q).slice(0, 5).sort(), q).toEqual(ATLANTIS)
      expect(searchDestinations(q, 50).every((d) => d.area === 'paradise-island'), q).toBe(true)
      expect(ids(q)[ids(q).length - 1], q).toBe('paradise-island-other')
    }
  })

  test('each Atlantis tower by its own name, and by the name it had', () => {
    expect(ids('atlantis royal')).toEqual(['atlantis-the-royal'])
    expect(ids('royal towers')).toEqual(['atlantis-the-royal'])
    expect(ids('coral towers')).toEqual(['atlantis-the-coral'])
    expect(ids('the cove')).toEqual(['atlantis-the-cove'])
    expect(ids('the reef')).toEqual(['atlantis-the-reef'])
    expect(ids('harborside')).toEqual(['atlantis-harborside-resort'])
    expect(ids('The Royal at Atlantis, Autograph Collection')).toEqual(['atlantis-the-royal'])
  })

  test('Baha Mar\'s three hotels first, however it is spelled', () => {
    for (const q of ['baha mar', 'bahamar', 'Baha Mar']) {
      expect(ids(q).slice(0, 3), q).toEqual(['grand-hyatt-baha-mar', 'rosewood-baha-mar', 'sls-baha-mar'])
      expect(searchDestinations(q, 50).every((d) => d.area === 'cable-beach'), q).toBe(true)
    }
  })

  test('the airport the guest flies into: there is one, and it changes nothing', () => {
    expect([...AIRPORT_CODES]).toEqual(['NAS'])
    for (const q of ['riu', 'atlantis', 'downtown', '']) expect(ids(q, 'NAS'), q).toEqual(ids(q))
  })

  test('a hotel by the name it used to have', () => {
    // Sandals Royal Bahamian became Sandals Bahamas Nassau; the Hilton downtown is the British Colonial again; the
    // Ocean Club was One&Only's until Four Seasons took it.
    for (const q of ['royal bahamian', 'Sandals Royal Bahamian']) expect(ids(q), q).toEqual(['sandals-bahamas-nassau'])
    for (const q of ['hilton', 'British Colonial Hilton']) expect(ids(q), q).toEqual(['british-colonial-nassau'])
    expect(ids('one and only ocean club')).toEqual(['the-ocean-club-four-seasons'])
    expect(ids('superclubs breezes')).toEqual(['breezes-bahamas'])
    // "Royal" alone is The Royal at Atlantis and Sandals' old name: both, never only one.
    for (const q of ['royal', 'royal bahamas']) expect(ids(q), q).toEqual(['atlantis-the-royal', 'sandals-bahamas-nassau'])
  })

  test('words in any order', () => {
    expect(ids('nassau breezes')).toEqual(['breezes-bahamas'])
    expect(ids('mar baha rosewood')).toEqual(['rosewood-baha-mar'])
    expect(ids('colonial british')).toEqual(['british-colonial-nassau'])
  })

  test('punctuation does not have to be typed', () => {
    // The apostrophe, the comma, the slash and the ampersand are exactly what a guest leaves out.
    for (const q of ['stones throw', "stone's throw away", 'a stones throw away']) expect(ids(q), q).toEqual(['a-stones-throw-away'])
    expect(ids('the ocean club a four seasons resort')).toEqual(['the-ocean-club-four-seasons'])
    expect(ids('courtyard nassau downtown junkanoo beach')).toEqual(['courtyard-nassau-downtown'])
    expect(ids('nassau harbour club hotel and marina')).toEqual(['nassau-harbour-club'])
  })

  test('the cruise port by the words people use, first', () => {
    for (const q of ['cruise port', 'cruise ship', 'cruise terminal', 'Prince George Wharf', 'nassau cruise port']) expect(ids(q), q).toEqual(['nassau-cruise-port'])
    // "port" is inside Sandyport; the port itself comes first.
    expect(ids('port')[0]).toBe('nassau-cruise-port')
    expect(ids('the port')[0]).toBe('nassau-cruise-port')
  })

  test('a place lists its own hotels first, fallback last among them', () => {
    const cases: Array<[string, string, string]> = [
      ['paradise island', 'paradise-island', 'paradise-island-other'],
      ['cable beach', 'cable-beach', 'cable-beach-other'],
      ['lyford cay', 'lyford-cay', 'lyford-cay-other'],
      ['montagu', 'montagu', 'montagu-other'],
      ['south ocean', 'south-ocean', 'south-ocean-other'],
    ]
    for (const [q, area, other] of cases) {
      const r = searchDestinations(q, 50)
      expect(r.length, q).toBeGreaterThan(1)
      expect(r.every((d) => d.area === area), q).toBe(true)
      expect(r[r.length - 1].id, q).toBe(other)
    }
    expect(first('lyford cay')).toBe('Lyford Cay Club')
    expect(first('montagu')).toBe('Montagu Beach Inn')
    // Downtown: its hotels, the cruise port beside them, its fallback.
    expect(new Set(searchDestinations('downtown', 50).map((d) => d.area))).toEqual(new Set(['downtown', 'cruise-port']))
    expect(ids('downtown')[ids('downtown').length - 1]).toBe('downtown-other')
  })

  test('nonsense finds nothing rather than everything', () => {
    expect(searchDestinations('zzzzz')).toHaveLength(0)
  })

  test('an empty query, and the country\'s name alone, offer the list', () => {
    expect(searchDestinations('').length).toBeGreaterThan(0)
    for (const q of ['Bahamas', 'the bahamas', 'The Commonwealth of The Bahamas']) expect(ids(q), q).toEqual(ids(''))
  })
})

describe('the type-ahead forgives what phones produce', () => {
  test('a one-letter typo still finds the brand', () => {
    expect(ids('Rui')).toEqual(['riu-palace-paradise-island'])
    expect(ids('sandles')).toEqual(['sandals-bahamas-nassau'])
    expect(ids('warick')).toEqual(['warwick-paradise-island'])
    expect(ids('goldwyn')).toEqual(['goldwynn-resort'])
    expect(ids('margaritavile')).toEqual(['margaritaville-beach-resort'])
    expect(ids('comfort suits')).toEqual(['comfort-suites-paradise-island'])
    expect(ids('montague')).toEqual(ids('montagu'))
  })

  test('and the spellings no single letter explains', () => {
    for (const q of ['greycliff', 'grey cliff', 'gray cliff']) expect(ids(q), q).toEqual(['graycliff-hotel'])
    for (const q of ['westwind', 'westwind ii', 'westwind 2']) expect(ids(q), q).toEqual(['westwind-club'])
  })

  test('a typo never pollutes an exact list', () => {
    // A three-letter token has to start a word: "sls" and "riu" list one hotel each, with no look-alikes.
    expect(ids('riu')).toEqual(['riu-palace-paradise-island'])
    expect(ids('sls')).toEqual(['sls-baha-mar'])
    // "bay" starts words of Bay View and the bay streets; it is not a typo of anything.
    expect(ids('bay view')).toEqual(['bay-view-suites-paradise-island'])
  })

  test('filler words are ignored', () => {
    for (const q of ['the riu hotel', 'hotel riu', 'riu resorts', 'riu bahamas']) expect(ids(q), q).toEqual(['riu-palace-paradise-island'])
    expect(ids('orchard hotel')).toEqual(['orchard-garden-hotel'])
  })

  test('a name in brackets on the card finds the row too', () => {
    expect(DESTINATIONS.filter((d) => /\(/.test(d.name)).map((d) => d.id)).toEqual(['nassau-cruise-port'])
    // A made-up former name on a real row shows that the search reads a hotel's the same way.
    const row = DESTINATIONS.find((d) => d.id === 'towne-hotel')!
    const real = row.name
    row.name = `${real} (formerly Zelvora Beach Club)`
    try {
      expect(ids('zelvora beach club')).toEqual(['towne-hotel'])
      expect(ids('zelvora club')).toEqual(['towne-hotel'])
    } finally {
      row.name = real
    }
  })

  test('a beach or district lists its hotels', () => {
    expect(ids('junkanoo beach')).toContain('margaritaville-beach-resort')
    expect(ids('cabbage beach')).toContain('riu-palace-paradise-island')
    expect(ids('love beach')).toContain('compass-point-beach-resort')
    expect(ids('orange hill')[0]).toBe('orange-hill-beach-inn')
    expect(ids('old fort bay')).toContain('lyford-cay-other')
    expect(ids('eastern road')).toContain('montagu-other')
    expect(ids('port new providence')).toEqual(['montagu-other'])
  })

  test('"hotel" with a place lists that place\'s hotels, not its "Other hotel or villa" row alone', () => {
    // "hotel" stands in the Other row's own name and in almost no hotel's, so every typed word matched that row and nothing else.
    const named = (q: string) => searchDestinations(q).filter((d) => d.hotelId)
    for (const [q, area] of [['hotel paradise island', 'paradise-island'], ['hotels on paradise island', 'paradise-island'], ['cable beach hotel', 'cable-beach'], ['hotel cable beach', 'cable-beach']] as const) {
      expect(named(q).length, q).toBeGreaterThan(5)
      expect(Array.from(new Set(named(q).map((d) => d.area))), q).toEqual([area])
      // The row for a place that is not listed still closes the list.
      expect(searchDestinations(q).slice(-1)[0].id, q).toBe(`${area}-other`)
    }
    expect(named('hotel nassau').length).toBeGreaterThan(5)
    // A villa is still the area's own row, and a hotel named with the word is still that hotel.
    expect(ids('villa paradise island')).toEqual(['paradise-island-other'])
    expect(ids('the riu hotel')).toEqual(['riu-palace-paradise-island'])
    expect(ids('towne hotel')[0]).toBe('towne-hotel')
  })

  test('a villa or Airbnb guest is offered the area rows, every one of them', () => {
    for (const q of ['airbnb', 'villa', 'private villa', 'apartment', 'vrbo house']) {
      expect(ids(q), q).toEqual(AREAS_WITH_OTHER.map((a) => `${a}-other`))
    }
  })

  test('and a villa in a place they name is that place\'s row, never a hotel with "villa" in its letters', () => {
    // "villa" is inside "Guanahani Village": a villa in Cable Beach was offered as the Blue Water Resort.
    expect(ids('a villa in Cable Beach')).toEqual(['cable-beach-other'])
    expect(ids('airbnb paradise island')).toEqual(['paradise-island-other'])
    // However the house is joined to its place: "on" is the start of "One and Only", and found The Ocean Club alone.
    for (const join of ['on', 'near', 'by', 'off', 'at', 'in', 'next to', 'close to']) {
      for (const house of ['a villa', 'house', 'an airbnb', 'our condo']) expect(ids(`${house} ${join} Paradise Island`), `${house} ${join}`).toEqual(['paradise-island-other'])
      expect(ids(`a villa ${join} Cable Beach`), join).toEqual(['cable-beach-other'])
      expect(ids(`a house ${join} Love Beach`), join).toEqual(['lyford-cay-other'])
    }
    expect(ids('villa lyford cay')).toEqual(['lyford-cay-other'])
    expect(ids('beach house love beach')).toEqual(['lyford-cay-other'])
    // The houses beside The Ocean Club are not the hotel.
    expect(ids('ocean club estates')).toEqual(['paradise-island-other'])
    expect(ids('the ocean club')).toEqual(['the-ocean-club-four-seasons'])
    // And a hotel whose own name is a lodging word and a place word is still that hotel.
    expect(ids('the island house')).toEqual(['the-island-house'])
    expect(ids('island house nassau')).toEqual(['the-island-house'])
  })

  test('before anything is typed, the popular resorts come first, then the areas', () => {
    expect(ids('').slice(0, 15)).toEqual([
      'atlantis-the-royal', 'grand-hyatt-baha-mar', 'sandals-bahamas-nassau', 'atlantis-the-coral', 'atlantis-the-cove',
      'riu-palace-paradise-island', 'breezes-bahamas', 'british-colonial-nassau', 'margaritaville-beach-resort',
      ...AREAS_WITH_OTHER.map((a) => `${a}-other`),
    ])
    // Everything else after them, once.
    expect(searchDestinations('', 100)).toHaveLength(DESTINATIONS.length)
    expect(new Set(searchDestinations('', 100).map((d) => d.id)).size).toBe(DESTINATIONS.length)
  })

  test('places are still browsed in table order, not by whoever starts with the place\'s name', () => {
    // "Paradise Island Beach Club" starts with the island's name; the list keeps the card's order.
    expect(names('paradise island').slice(0, 4)).toEqual(['Bay View Suites Paradise Island', 'Comfort Suites Paradise Island', 'Harborside Resort at Atlantis', 'Paradise Island Beach Club'])
  })
})

/**
 * On a sister site a guest searched for her resort by its full name, found
 * nothing although it was on the card, and priced her ride through the map
 * instead. The last pass finds a row whose own name is inside what was typed;
 * it must never offer a different hotel first, nor one in another place.
 */
describe('a full name from a booking finds the row', () => {
  test('the names guests paste', () => {
    for (const [q, id] of [
      ['Hotel Riu Palace Paradise Island - Adults Only, Nassau', 'riu-palace-paradise-island'],
      ['Riu Palace Paradise Island - All Inclusive Adults Only', 'riu-palace-paradise-island'],
      ['Warwick Paradise Island Bahamas - All Inclusive - Adults Only', 'warwick-paradise-island'],
      ['Grand Hyatt Baha Mar, West Bay Street, Nassau, New Providence, The Bahamas', 'grand-hyatt-baha-mar'],
      ['SLS at Baha Mar', 'sls-baha-mar'],
      ['Rosewood Baha Mar - A Luxury Resort', 'rosewood-baha-mar'],
      ['The Ocean Club, A Four Seasons Resort, Paradise Island, Bahamas', 'the-ocean-club-four-seasons'],
      ['Holiday Inn Express & Suites Nassau, an IHG Hotel', 'holiday-inn-express-nassau'],
      ['Courtyard by Marriott Nassau Downtown/Junkanoo Beach', 'courtyard-nassau-downtown'],
      ['Comfort Suites Paradise Island, Casino Drive, Nassau', 'comfort-suites-paradise-island'],
      ['Breezes Resort & Spa All Inclusive, Bahamas', 'breezes-bahamas'],
      ['Margaritaville Beach Resort - Nassau', 'margaritaville-beach-resort'],
      ['The Reef Atlantis, Autograph Collection', 'atlantis-the-reef'],
    ] as const) expect(ids(q), q).toEqual([id])
  })

  test('a hotel\'s own name with the place after it, as booking sites write it, is that hotel', () => {
    const wrong: string[] = []
    for (const d of DESTINATIONS.filter((x) => x.hotelId)) {
      for (const after of [', Nassau', ', Nassau, The Bahamas', ' Nassau Bahamas', ', Paradise Island', ', New Providence']) {
        const r = searchDestinations(`${d.name}${after}`, 40)
        if (r[0]?.id !== d.id) wrong.push(`${d.name}${after}: ${r[0]?.name ?? 'nothing'}`)
      }
    }
    expect(wrong).toEqual([])
  })

  test('a brand alone, or a place we do not serve, finds nothing', () => {
    // The brands here have resorts in other countries, and on The Bahamas' other islands.
    for (const q of [
      'Harbour Island', 'Harbor Island', 'Marsh Harbor', 'Sandals Emerald Bay, Exuma', 'Sandals Emerald Bay', 'Sandals Royal Barbados', 'Sandals Ochi', 'Riu Palace Antillas',
      'Riu Palace Aruba', 'Riu Palace Cancun', 'Riu Palace Bavaro', 'Margaritaville Hollywood Beach Resort', 'Margaritaville Island Reserve Cap Cana',
      'Four Seasons Miami', 'Grand Lucayan Freeport', 'Hilton at Resorts World Bimini', 'Viva Wyndham Fortuna Beach', 'Pink Sands Eleuthera',
      'Bahama Beach Club, Treasure Cay, Abaco', 'Breezes, Freeport', 'Holiday Inn Express Miami', 'Wyndham', 'Exuma', 'Freeport',
    ]) expect(ids(q), q).toEqual([])
  })

  test('every row, under three booking-site suffixes, is found first or not at all', () => {
    const suffixes = [', An Autograph Collection All-Inclusive Resort - Adults Only', ' Resort & Spa Adults Only Bahamas', ' Luxury Collection by Marriott']
    const unnamed: string[] = []
    const wrong: string[] = []
    for (const d of DESTINATIONS) {
      if (d.id.endsWith('-other')) continue
      for (const s of suffixes) {
        const r = searchDestinations(d.name + s, 40, d.airport)
        if (r.length === 0) { unnamed.push(d.id); continue }
        if (r[0].id !== d.id) wrong.push(`${d.name}${s}: ${r[0].id}`)
      }
    }
    // Names that are one word and filler: still found by their plain name,
    // never guessed from a longer one.
    expect({ wrong, unnamed: Array.from(new Set(unnamed)).sort() }).toEqual({
      wrong: [],
      unnamed: ['albany-bahamas', 'breezes-bahamas', 'graycliff-hotel', 'nassau-cruise-port', 'towne-hotel'],
    })
  })

  test('a hotel name with another island or town after it is never offered', () => {
    const offered: string[] = []
    for (const town of ['Freeport', 'Exuma', 'Bimini', 'Eleuthera', 'Marsh Harbour', 'Miami']) {
      for (const d of DESTINATIONS) {
        if (d.id.endsWith('-other')) continue
        for (const join of [' ', ', ', ' Adults Only ']) {
          const r = searchDestinations(`${d.name}${join}${town}`)
          if (r.length) offered.push(`${d.name}${join}${town}: ${r[0].id}`)
        }
      }
    }
    expect(offered).toEqual([])
  })
})

/**
 * A sister site's hotel pages, fare tables, llms.txt and agents' tools were
 * still saying "reopens 25 Aug 2026" in November. A reopening label is said
 * only while its date is ahead, on Nassau's clock.
 */
describe('a reopening date that has passed is no longer said', () => {
  const at = (iso: string) => new Date(iso)
  test('a day: said through that day on the local clock, not after', async () => {
    const { reopensAhead } = await import('../../lib/airport-transfers')
    expect(reopensAhead('25 Aug 2026', at('2026-08-25T12:00:00Z'))).toBe('25 Aug 2026')
    // 11:59 pm on the 25th in Nassau (daylight time, UTC-4) is 03:59 UTC on the 26th.
    expect(reopensAhead('25 Aug 2026', at('2026-08-26T03:59:00Z'))).toBe('25 Aug 2026')
    expect(reopensAhead('25 Aug 2026', at('2026-08-26T04:00:00Z'))).toBeNull()
    expect(reopensAhead('25 Aug 2026', at('2026-11-13T12:00:00Z'))).toBeNull()
    expect(reopensAhead('1 Dec 2026', at('2026-11-13T12:00:00Z'))).toBe('1 Dec 2026')
  })
  test('a quarter and a year: said to the end of each', async () => {
    const { reopensAhead } = await import('../../lib/airport-transfers')
    expect(reopensAhead('Q1 2027', at('2027-04-01T03:59:00Z'))).toBe('Q1 2027')
    expect(reopensAhead('Q1 2027', at('2027-04-01T04:00:00Z'))).toBeNull()
    // New Year's midnight is winter time, UTC-5.
    expect(reopensAhead('2027', at('2028-01-01T04:59:00Z'))).toBe('2027')
    expect(reopensAhead('2027', at('2028-01-01T05:00:00Z'))).toBeNull()
  })
  test('nothing recorded says nothing, and a label in another shape is said as written', async () => {
    const { reopensAhead } = await import('../../lib/airport-transfers')
    expect(reopensAhead(undefined)).toBeNull()
    expect(reopensAhead('')).toBeNull()
    expect(reopensAhead('early 2027', at('2030-01-01T00:00:00Z'))).toBe('early 2027')
  })
  test('every label on the rate card is in a shape this reads', async () => {
    const { reopensAhead, DESTINATIONS } = await import('../../lib/airport-transfers')
    for (const d of DESTINATIONS.filter((x) => x.reopens)) {
      // Far enough ahead that every dated label has passed: only an unreadable one would survive.
      expect(reopensAhead(d.reopens, at('2040-01-01T00:00:00Z')), `${d.name}: "${d.reopens}"`).toBeNull()
    }
  })
})
