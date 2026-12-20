import { describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { singleExperiences } from '../../lib/experiences'
import { filterExperiences } from '../../lib/explore-search'
import { areaLabel, headerSearch, headerSearchHref } from '../../lib/header-search'
import { HOME_AIRPORT } from '../../lib/airports'
import { DESTINATIONS } from '../../lib/airport-transfers'
import { TRANSFER_AREAS } from '../../lib/transfer-area-list'

/**
 * The header's search (components/TopNav), and two faults it must not have again:
 * - on a desktop, typing in Where and then opening Who left the results list open under the guests panel, the two
 *   overlapping: the close-on-outside handler stood down for a press inside ANY dropdown, so opening one never closed
 *   another. Each dropdown has a name, and every one that does not hold the press or the focus closes;
 * - the phone's sheet listed four tours where its Search opened a page that counted five: the list stopped at four. It
 *   lists every tour the explore page counts, by the explore page's own filter.
 *
 * Three tours are on sale, so six made-up ones ("Reef Walk 1 (test)" and on) are added to the catalogue here: a list
 * that stopped at any number under six would show it.
 */
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  const walks = Array.from({ length: 6 }, (_, i) => ({ ...CATALOG[0], id: 951 + i, title: `Reef Walk ${i + 1} (test)`, description: 'A made-up walk over the reef.', tags: ['Reef Walk'] }))
  return { CATALOG: [...CATALOG, ...walks] }
})
const REAL = singleExperiences.filter((e) => e.id < 900)

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const nav = read('components/TopNav.tsx')

describe('opening one header panel puts the others away', () => {
  test('each dropdown is named, and the handler closes every one the press or the focus is not inside', () => {
    expect(nav).toContain('data-dropdown="where"')
    expect(nav).toContain('data-dropdown="who"')
    expect(nav).toContain('data-dropdown="profile"')
    expect(nav).not.toMatch(/\sdata-dropdown(?=\s|>)/) // no unnamed dropdown left in the header
    expect(nav).toContain("const own = (e.target as HTMLElement).closest?.('[data-dropdown]')?.getAttribute('data-dropdown')")
    expect(nav).toContain("if (own !== 'who') setShowGuests(false)")
    expect(nav).toContain("if (own !== 'where') setShowWhere(false)")
    expect(nav).toContain("if (own !== 'profile') setShowProfileMenu(false)")
    // The old stand-down for a press in any dropdown is gone.
    expect(nav).not.toContain("if (target.closest?.('[data-dropdown]')) return")
    // Pressed and focused alike (a tab into another panel closes this one).
    expect(nav).toContain("document.addEventListener('mousedown', close)")
    expect(nav).toContain("document.addEventListener('focusin', close)")
  })
})

describe('the tours the search lists are the tours its results page counts', () => {
  test('every match, by the explore page\'s own filter, with no cap', () => {
    for (const q of ['city tour', 'flamingos', 'fish fry', 'private tour', 'beaches', 'reef walk']) {
      expect(headerSearch(q).tours.length, q).toBeGreaterThan(0)
      expect(headerSearch(q).tours.map((e) => e.id), q).toEqual(filterExperiences(singleExperiences, { search: q }).map((e) => e.id))
    }
    expect(read('components/ExploreView.tsx')).toContain('filterExperiences(singleExperiences, { search, cat: activeCat })')
  })

  test('more than the four the list used to stop at, and every real tour a guest\'s words find', () => {
    expect(headerSearch('reef walk').tours).toHaveLength(6)
    // Both tours that see the city, the sightseeing one and the one with the flamingos and the Fish Fry.
    expect(headerSearch('city tour').tours.map((e) => e.title)).toEqual(['Nassau Sightseeing Tour', 'Nassau Tour with Flamingos & Fish Fry'])
  })
})

/**
 * What a guest types for their hotel: with or without accents, by a former name, and each hotel once. A hotel that
 * exists must never read "No destinations found", nor send Search to an empty tours page.
 */
describe('a hotel or a town, as a guest types it', () => {
  const names = (q: string) => headerSearch(q).hotels.map((d) => d.name)

  test('with or without its accents, the same hotels', () => {
    // No hotel here is written with one, but a phone's keyboard or a guest's own language adds them.
    for (const [plain, accented] of [['atlantis', 'Atlántis'], ['sandals', 'Sándals'], ['graycliff', 'Gráycliff'], ['montagu beach', 'Montagú Beach']]) {
      expect(names(plain).length, plain).toBeGreaterThan(0)
      expect(names(plain), plain).toEqual(names(accented))
      expect(headerSearch(plain).none, plain).toBe(false)
    }
    expect(names('sandals')).toEqual(['Sandals Bahamas Nassau'])
  })

  test('each hotel once, from Nassau airport', () => {
    for (const q of ['atlantis', 'baha mar', 'paradise island', 'riu', 'margaritaville', 'downtown']) {
      const { hotels } = headerSearch(q)
      expect(hotels.length, q).toBeGreaterThan(0)
      expect(new Set(hotels.map((d) => d.name)).size, q).toBe(hotels.length)
      expect(hotels.every((d) => d.airport === HOME_AIRPORT), q).toBe(true)
    }
  })

  test('a hotel\'s former name finds the hotel it is now', () => {
    expect(names('royal bahamian')).toEqual(['Sandals Bahamas Nassau'])
    expect(names('british colonial hilton')).toEqual(['British Colonial Nassau'])
  })

  test('every named hotel comes before an area\'s "Other hotel or villa" row, which answers first only when it answers best', () => {
    // "Atlantis" is five hotels, and the row for the rest of Paradise Island stood in the fifth's place.
    expect(names('atlantis')).toEqual(['Harborside Resort at Atlantis', 'The Coral at Atlantis', 'The Cove at Atlantis', 'The Reef at Atlantis', 'The Royal at Atlantis'])
    expect(names('montagu').slice(-1)[0]).toMatch(/^Other hotel or villa/)
    for (const q of ['villa', 'airbnb']) expect(names(q).every((n) => n.startsWith('Other hotel or villa')), q).toBe(true)
  })

  test('Enter opens what was asked for: one hotel its fare, several of one area that area\'s page', () => {
    expect(headerSearchHref('atlantis')).toBe('/transfers/to/paradise-island')
    expect(headerSearchHref('riu')).toBe('/transfers?to=riu-palace-paradise-island')
    expect(headerSearchHref('graycliff')).toBe('/transfers?to=graycliff-hotel')
    expect(headerSearchHref('villa')).toBe('/transfers')
  })

  test('an area we drive to leads with its own page, by either half of its name', () => {
    for (const [q, slug] of [
      ['paradise island', 'paradise-island'], ['Cable Beach', 'cable-beach'], ['baha mar', 'cable-beach'], ['downtown', 'downtown'], ['cruise port', 'cruise-port'],
      ['lyford cay', 'lyford-cay'], ['love beach', 'lyford-cay'], ['south ocean', 'south-ocean'], ['albany', 'south-ocean'], ['montagu', 'montagu'], ['Montague', 'montagu'], ['bahamar', 'cable-beach'], ['eastern road', 'montagu'],
    ]) {
      expect(headerSearch(q).area?.slug, q).toBe(slug)
      // A place to ride to, not every tour whose words mention it.
      expect(headerSearch(q).tours, q).toEqual([])
    }
    expect(headerSearch('sandals').area).toBeNull()
  })

  test('beside a tour, only hotels with the words in their own name: "flamingos" is a tour, not a guess at a hotel', () => {
    expect(names('flamingos')).toEqual([])
    expect(names('city tour')).toEqual([])
    const bahamas = headerSearch('bahamas')
    expect(bahamas.tours.length).toBeGreaterThan(0)
    expect(bahamas.hotels.length).toBeGreaterThan(0)
    expect(bahamas.hotels.every((d) => d.name.includes('Bahamas') && !d.id.endsWith('-other'))).toBe(true)
  })

  test('the city itself: its tours come first, as every one of them is there, with the hotels that carry its name', () => {
    // "Nassau" is where every tour runs and six of the seven ride areas stand, not the downtown one alone.
    for (const q of ['nassau', 'Nassau']) {
      expect(headerSearch(q).tours.map((e) => e.id), q).toEqual(expect.arrayContaining(REAL.map((e) => e.id)))
      expect(headerSearch(q).hotels.every((d) => d.name.includes('Nassau') && !d.id.endsWith('-other')), q).toBe(true)
    }
  })

  test('the ride itself, by the words guests use for it and the airport\'s own', () => {
    for (const q of ['airport', 'airport transfer', 'taxi', 'Nassau airport', 'Lynden Pindling', 'NAS']) {
      expect(headerSearch(q).rides, q).toBe(true)
      expect(headerSearch(q).none, q).toBe(false)
    }
  })

  test('nothing found says so once, and only then', () => {
    expect(headerSearch('zzzz').none).toBe(true)
    expect(headerSearch('b')).toMatchObject({ browsing: true, none: false })
    expect(headerSearch('  ')).toMatchObject({ browsing: true, none: false })
    const list = read('components/HeaderSearchResults.tsx')
    expect(list.match(/t\('No destinations found'\)/g)).toHaveLength(1)
    expect(list).toContain('{hits.none && (')
  })
})

describe('Search goes where the list points', () => {
  test('a tour to the explore page, an area to its page, a hotel to its fare, the ride to the rides page', () => {
    expect(headerSearchHref('')).toBe('/explore')
    expect(headerSearchHref('flamingos')).toBe('/explore?q=flamingos')
    expect(headerSearchHref('baha mar')).toBe('/transfers/to/cable-beach')
    expect(headerSearchHref('sandals')).toBe('/transfers?to=sandals-bahamas-nassau')
    expect(headerSearchHref('airport')).toBe('/transfers')
    expect(headerSearchHref('villa')).toBe('/transfers')
    expect(headerSearchHref('zzzz')).toBe('/explore?q=zzzz')
  })

  test('the city to its tours, and the airport\'s code to the rides page', () => {
    expect(headerSearchHref('Nassau')).toBe('/explore?q=Nassau')
    expect(headerSearchHref('NAS')).toBe('/transfers')
  })

  test('every area and every hotel on the card, typed by its own name, opens a ride and never an empty tours page', () => {
    for (const a of TRANSFER_AREAS) {
      expect(headerSearchHref(a.mapName), a.mapName).toBe(`/transfers/to/${a.slug}`)
      expect(headerSearchHref(areaLabel(a)), areaLabel(a)).toBe(`/transfers/to/${a.slug}`)
    }
    for (const d of DESTINATIONS.filter((x) => !x.id.endsWith('-other'))) {
      const href = headerSearchHref(d.name)
      expect(href.startsWith('/transfers') || headerSearch(d.name).tours.length > 0, `${d.name} -> ${href}`).toBe(true)
    }
  })

  test('the box, the button and the phone\'s sheet all use it', () => {
    expect(nav.match(/router\.push\(headerSearchHref\(where\)\)/g)).toHaveLength(4)
  })
})
