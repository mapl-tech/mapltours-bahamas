import { describe, expect, test } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AREA_PHOTOS } from '../../lib/images'
import { ZONES } from '../../lib/airport-transfers'
import { TRANSFER_AREAS } from '../../lib/transfer-area-list'
import media from '../../lib/partner-media.json'

/**
 * The seven parts of the island we drive to, each with a photo taken there (lib/images AREA_PHOTOS): the "Where are you
 * headed?" cards on the rides pages (components/transfers/AreaCarousel). Until Dec 20 2026 they were also the home
 * page's Popular destinations, which since then are Nassau and the places our tours go (lib/popular-places), three of
 * them with these same photos. A card that showed another place would be a promise the page it opens breaks.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const onDisk = (p: string) => join(process.cwd(), 'public', p)
const sha = (p: string) => createHash('sha256').update(readFileSync(onDisk(p))).digest('hex')
const areas = TRANSFER_AREAS.map((a) => a.slug)

describe('every ride area has a photo of its own', () => {
  test('the seven areas the fare card sells, no more and no fewer', () => {
    expect(areas).toHaveLength(7)
    expect(new Set(Object.values(ZONES).map((z) => z.area))).toEqual(new Set(areas))
    expect(Object.keys(AREA_PHOTOS).sort()).toEqual([...areas].sort())
  })

  test('each says what it shows and where its crop is held, and no two are the same file', () => {
    for (const a of areas) {
      const p = AREA_PHOTOS[a]
      expect(p.src, a).toMatch(/^\/media\/partners\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/)
      // The point the crop keeps, from a phone's 3:4 tile to a desktop's 4:3 and 16:9.
      expect(p.position, a).toMatch(/^(100|[1-9]?\d)% (100|[1-9]?\d)%$/)
      expect(p.shows.length, a).toBeGreaterThan(5)
      expect(p.shows, a).not.toMatch(/[–—]/)
    }
    expect(new Set(areas.map((a) => AREA_PHOTOS[a].src)).size).toBe(areas.length)
    expect(new Set(areas.map((a) => AREA_PHOTOS[a].shows)).size, 'two areas say they show the same thing').toBe(areas.length)
  })

  test('each is on disk, no two alike to the byte, and on record with where it came from', () => {
    const records = new Map((media as unknown as { files: { file: string; shows?: string; source?: string; licence?: string; owner?: string }[] }).files.map((f) => [f.file, f]))
    for (const a of areas) {
      const { src: file } = AREA_PHOTOS[a]
      expect(existsSync(onDisk(file)), `${a}: ${file}`).toBe(true)
      const r = records.get(file)
      expect(r, `${a}: ${file} is not in lib/partner-media.json`).toBeDefined()
      expect(r!.source, file).toMatch(/^https:\/\//)
      expect(r!.shows, file).toBeTruthy()
      expect(['granted', 'pending'], file).toContain(r!.licence)
    }
    expect(new Set(areas.map((a) => sha(AREA_PHOTOS[a].src))).size, 'two areas share a photo').toBe(areas.length)
  })
})

describe('the rides pages\' cards read the same photos', () => {
  test('one card per area, each with its own area\'s photo', () => {
    const cards = src('components/transfers/AreaCarousel.tsx')
    expect(cards).toContain('const photo = AREA_PHOTOS[a.slug]')
    expect(cards).toContain('return TRANSFER_AREAS.map((a) => {')
  })
})

// The home page's Popular destinations, since Dec 20 2026 Nassau and the places our tours go: popular-places.spec.ts.
// How the rail moves (a row that never ends, at every width): tests/unit/destination-loop.spec.tsx.
