import { describe, expect, test } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { POPULAR_PLACES } from '../../lib/popular-places'
import { singleExperiences } from '../../lib/experiences'
import { filterExperiences } from '../../lib/explore-search'
import media from '../../lib/partner-media.json'

/**
 * The home page's Popular destinations: Nassau, then the places our tours go (owner, Dec 20 2026: "Popular destinations
 * needs to be of tours and only city", then, asked, "Nassau + where tours go"). Until that day the row was the seven
 * ride areas with their airport fares, which stay on /transfers. How the row moves: destination-loop.spec.tsx; that no
 * tile's photo shows twice on the page: home-photos-once.spec.ts.
 */
const records = new Map((media as unknown as { files: { file: string; licence: string; shows?: string }[] }).files.map((f) => [f.file, f]))

describe('Popular destinations: Nassau, then the places the tours go', () => {
  test('the city first, then the places by how many tours go there, none twice', () => {
    expect(POPULAR_PLACES[0].name).toBe('Nassau')
    // Every tour runs from Nassau, so the city finds them all.
    expect(POPULAR_PLACES[0].tours).toBe(singleExperiences.length)
    const rest = POPULAR_PLACES.slice(1).map((p) => p.tours)
    expect(rest).toEqual([...rest].sort((a, b) => b - a))
    expect(new Set(POPULAR_PLACES.map((p) => p.name)).size).toBe(POPULAR_PLACES.length)
    expect(POPULAR_PLACES.map((p) => p.name)).toEqual(['Nassau', 'Paradise Island', 'Ardastra Gardens', 'Arawak Cay Fish Fry', 'Blue Lagoon Island', 'Cable Beach'])
  })

  test('each tile opens /explore searching its name, and its count is what that search finds', () => {
    for (const p of POPULAR_PLACES) {
      expect(p.href, p.name).toBe(`/explore?q=${encodeURIComponent(p.name)}`)
      expect(p.tours, p.name).toBe(filterExperiences(singleExperiences, { search: p.name }).length)
      expect(p.tours, `${p.name}: no tour on sale goes there, so it would not be drawn`).toBeGreaterThan(0)
    }
  })

  test('each photo is on disk and on record, taken at that place, its crop held as "x% y%"', () => {
    for (const p of POPULAR_PLACES) {
      expect(existsSync(`public${p.image}`), p.image).toBe(true)
      const r = records.get(p.image)
      expect(r, `${p.image} is not in lib/partner-media.json`).toBeDefined()
      expect(['granted', 'pending'], p.image).toContain(r!.licence)
      // The place itself, by its record: the city's square, the island, the gardens, the cay, the beach.
      const where = p.name === 'Nassau' ? /Nassau/ : p.name === 'Arawak Cay Fish Fry' ? /Fish Fry/ : p.name === 'Cable Beach' ? /Cable Beach/ : new RegExp(p.name)
      expect(r!.shows, p.name).toMatch(where)
      expect(p.imagePosition, p.name).toMatch(/^(100|[1-9]?\d)% (100|[1-9]?\d)%$/)
    }
  })

  test('the home page hands the row to the rail, and the tiles say tours, not fares', () => {
    expect(readFileSync('app/page.tsx', 'utf8')).toContain('<FeedView rideFrom={cheapestFare(\'one_way\')} places={POPULAR_PLACES} />')
    const rail = readFileSync('components/DestinationRail.tsx', 'utf8')
    expect(rail).toContain("const countLabel = (n: number) => (n === 1 ? t('1 tour') : t('{n} tours').replace('{n}', String(n)))")
    expect(rail).not.toContain('Airport ride from')
  })
})
