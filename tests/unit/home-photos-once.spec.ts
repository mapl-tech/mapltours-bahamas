import { describe, test, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { CATALOG } from '../../lib/catalogue'
import { AREA_PHOTOS, CULTURE_IMAGE, GUIDE_PHOTOS, HERO, HERO_POSTER, PLACE_PHOTOS, RIDES_HERO_IMAGE, SITE_IMAGES } from '../../lib/images'
import { POPULAR_PLACES } from '../../lib/popular-places'
import media from '../../lib/partner-media.json'

/**
 * The owner's rule: "Try not to use the same images twice for tours". The home page shows each tour's card photo
 * (`image`), its story circle (`storyImage`, a photo of its own), Popular destinations' tiles (lib/popular-places) and
 * the culture band, and its desktop grid ("More experiences") leaves out the tours it has already led with. No picture
 * may stand for two things there,
 * and across the rest of the site each page has one of its own. Files are compared by their bytes too, so the same
 * photo saved under two names counts as one.
 *
 * Red until the photographs arrive (public/media/partners): the registry holds stand-in names until then.
 */
const sha = (src: string) => createHash('sha256').update(readFileSync(`public${src}`)).digest('hex')
const tours = CATALOG.map((t) => ({ id: t.id, image: t.image as string, story: t.storyImage as string | undefined }))
const records = new Map((media as unknown as { files: { file: string; tourPlanId?: number }[] }).files.map((f) => [f.file, f]))

describe('each photo on the home page stands for one thing', () => {
  test('every tour has a card photo of its own, on disk and on record for that tour', () => {
    expect(tours).toHaveLength(4)
    for (const t of tours) {
      expect(existsSync(`public${t.image}`), `${t.id} ${t.image}`).toBe(true)
      expect(records.get(t.image)?.tourPlanId, `${t.id} ${t.image}`).toBe(t.id)
    }
    const files = tours.map((t) => sha(t.image))
    expect(new Set(files).size, 'two tours open on the same file').toBe(tours.length)
  })

  test('every story circle has a photo of its own tour, not its card photo, shared with no other tour', () => {
    const cards = new Set(tours.map((t) => sha(t.image)))
    const stories = new Set<string>()
    for (const t of tours) {
      expect(t.story, `tour ${t.id} has no story photo, so its circle would repeat its card`).toBeTruthy()
      const story = t.story as string
      expect(existsSync(`public${story}`), `${t.id} ${story}`).toBe(true)
      // On record for the same tour: the circle shows this tour, not a neighbour's day.
      expect(records.get(story)?.tourPlanId, `${t.id} ${story}`).toBe(t.id)
      const h = sha(story)
      expect(cards.has(h), `tour ${t.id}'s story photo is a card photo`).toBe(false)
      expect(stories.has(h), `tour ${t.id}'s story photo is another tour's`).toBe(false)
      stories.add(h)
    }
  })

  test('the culture band and the place tiles use no tour\'s picture, nor each other\'s', () => {
    const used = new Map(tours.flatMap((t) => [[sha(t.image), `tour ${t.id}'s card`], ...(t.story ? [[sha(t.story), `tour ${t.id}'s circle`]] : [])] as [string, string][]))
    const claim = (file: string, what: string) => {
      const h = sha(file)
      expect(used.get(h), `${what} (${file}) repeats a picture`).toBeUndefined()
      used.set(h, what)
    }
    claim(CULTURE_IMAGE, 'the culture band')
    claim(HERO_POSTER, 'the hero\'s still')
    // Exactly what the page draws: a tile for each place a tour goes.
    for (const p of POPULAR_PLACES) claim(p.image, `the ${p.name} tile`)
    // The rides pages' area cards and the journal's guides are pages of their own: no two of each alike.
    for (const set of [AREA_PHOTOS, GUIDE_PHOTOS]) {
      const files = Object.values(set).map((p) => sha(p.src))
      expect(new Set(files).size).toBe(files.length)
    }
  })

  test('the desktop grid leaves out the tours the page has already led with, and is not drawn when it would be empty', () => {
    const src = readFileSync('components/FeedView.tsx', 'utf8')
    expect(src).toMatch(/const rest = singleExperiences\.filter\(\(e\) => !leadTours\.some\(\(v\) => v\.id === e\.id\)\)/)
    expect(src).toMatch(/const visible = rest\.slice\(0, visibleCount\)/)
    expect(src).toMatch(/if \(rest\.length === 0\) return null/)
    // Every tour is led with today, so nothing is left for the grid, and none is missing from the page.
    const lead = /const LEAD_TOUR_IDS = \[([^\]]+)\]/.exec(src)![1].split(',').map(Number)
    expect([...lead].sort()).toEqual(CATALOG.map((t) => t.id).sort())
  })

  test('the tours stand once, all of them in Private tours, and no second list repeats them', () => {
    // The owner, Dec 20 2026: "in the Plan your trip put all tours", then "What is the difference between Private tours
    // and Plan your trip on the home page?". Plan your trip had become the same four tours again, under the grid, with
    // the journal's pictures; it left the page, and Private tours is where every tour on sale stands.
    const src = readFileSync('components/FeedView.tsx', 'utf8')
    expect(src).toContain("{t('Private tours')}")
    expect(src).not.toMatch(/PlanTripSection|label="Plan your trip"|t\('Plan your trip'\)|planTours|PLAN_PHOTOS|home-plan/)
    expect(readFileSync('app/globals.css', 'utf8')).not.toContain('.home-plan')
    // One list of them on a desktop and one on a phone, each drawn from the same tours.
    expect(src.match(/<TourRail items=\{leadTours\} \/>/g)).toHaveLength(1)
    expect(src.match(/className="grid-trending hide-mobile" data-count=\{leadTours\.length\}/g)).toHaveLength(1)
  })
})

describe('each page of the site has a picture of its own', () => {
  test('no two pages, and nothing on the home page, share one; the sign-in and the legal pages may share theirs', () => {
    // The home page's own, the rides pages' area cards and the journal's guides; a tile or card may borrow one of the
    // last two (the same picture of the same place), so each file is named once.
    const home = Array.from(new Set([...tours.flatMap((t) => [t.image, t.story!]), CULTURE_IMAGE, HERO, RIDES_HERO_IMAGE.src, ...Object.values(AREA_PHOTOS).map((p) => p.src), ...Object.values(PLACE_PHOTOS).map((p) => p.src), ...Object.values(GUIDE_PHOTOS).map((p) => p.src)]))
    const quiet: string[] = [SITE_IMAGES.login, SITE_IMAGES.driverLogin, SITE_IMAGES.legal]
    const pages = Object.values(SITE_IMAGES).filter((f) => !quiet.includes(f))
    const all = [...home, ...pages, ...Array.from(new Set(quiet))]
    expect(new Set(all).size, 'a picture is named twice').toBe(all.length)
    for (const f of all) expect(existsSync(`public${f}`), f).toBe(true)
    const hashes = all.map((f) => [sha(f), f] as const)
    const seen = new Map<string, string>()
    for (const [h, f] of hashes) {
      expect(seen.get(h), `${f} is the same picture`).toBeUndefined()
      seen.set(h, f)
    }
  })
})
