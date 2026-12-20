import { describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TOUR_DESTINATIONS, experiences } from '@/lib/experiences'
import { DESTINATIONS } from '@/lib/airport-transfers'
import { TRANSFER_AREAS } from '@/lib/transfer-area-list'
import { areaLabel } from '@/lib/header-search'

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

/**
 * Every list of places keeps one React key per entry. Keyed by a name two entries share, React logs "Encountered two
 * children with the same key" on every load and may draw one entry twice: the family's sister site had one park's name
 * in three provinces. The tours' own places (TOUR_DESTINATIONS) are one entry per place AND province, so they are keyed
 * by both. Every tour here is in Nassau, so no name repeats today, and the repeat is held to three made-up tours below.
 */
describe('destination lists keep one React key per entry', () => {
  test('a place name alone repeats; place and province never do', async () => {
    // The real list: one island, so each place once, and each key once.
    expect(TOUR_DESTINATIONS).toEqual([{ name: 'Nassau', parish: 'New Providence', count: experiences.length }])
    const keys = TOUR_DESTINATIONS.map((d) => `${d.name}|${d.parish}`)
    expect(new Set(keys).size).toBe(keys.length)

    // Three made-up tours to one place name on three islands (there is a Blue Hole on many of them): the catalogue is
    // read again with them in it.
    vi.resetModules()
    vi.doMock('@/lib/catalogue', async (importOriginal) => {
      const real = await importOriginal<typeof import('@/lib/catalogue')>()
      const base = real.CATALOG[0]
      const twin = (id: number, parish: string) => ({ ...base, id, title: `Blue Hole ${parish} (test)`, destination: 'Blue Hole', parish })
      return { CATALOG: [...real.CATALOG, twin(991, 'Andros'), twin(992, 'Long Island'), twin(993, 'Grand Bahama')] }
    })
    try {
      const { TOUR_DESTINATIONS: withTwins } = await import('@/lib/experiences')
      expect(withTwins.map((d) => d.name).filter((n) => n === 'Blue Hole')).toHaveLength(3)
      const twinKeys = withTwins.map((d) => `${d.name}|${d.parish}`)
      expect(new Set(twinKeys).size).toBe(twinKeys.length)
    } finally {
      vi.doUnmock('@/lib/catalogue')
      vi.resetModules()
    }
  })

  test('the header\'s search keys an area, a tour and a hotel by its own id, never by a name', () => {
    // One list for the desktop and the phone (components/HeaderSearchResults).
    const list = src('components/HeaderSearchResults.tsx')
    expect(Array.from(list.matchAll(/\bkey=\{([^}]+)\}/g), (m) => m[1])).toEqual(['a.slug', 'exp.id', 'd.id'])
    expect(src('components/TopNav.tsx').match(/<HeaderSearchResults/g)).toHaveLength(2)
    for (const ids of [TRANSFER_AREAS.map((a) => a.slug), experiences.map((e) => e.id), DESTINATIONS.map((d) => d.id)]) {
      expect(new Set<string | number>(ids).size).toBe(ids.length)
    }
  })

  test('the home page\'s rail keys each place by its name, which no two areas share', () => {
    expect(src('components/DestinationRail.tsx')).toContain('<li key={c.name}')
    const names = TRANSFER_AREAS.map(areaLabel)
    expect(new Set(names).size).toBe(names.length)
    // And it lists the ride areas (tests/unit/area-photos.spec.ts), not the tours' places.
    expect(src('components/FeedView.tsx')).not.toContain('TOUR_DESTINATIONS')
  })
})
