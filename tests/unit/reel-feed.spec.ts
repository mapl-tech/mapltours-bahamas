import { describe, expect, test, vi } from 'vitest'
import { closeTarget, orderFeed, swapReason, tripDayLabel } from '@/lib/reel-feed'
import { minutesBetween, tourPoint } from '@/lib/drive-times'
import { singleExperiences, slugify, type Experience } from '@/lib/experiences'

describe('orderFeed', () => {
  const slugs = (list: typeof singleExperiences) => list.map((e) => slugify(e.title))

  test('the requested tour is first and every tour appears once', () => {
    for (const e of singleExperiences) {
      const out = orderFeed(singleExperiences, slugify(e.title))
      expect(out[0]).toBe(e)
      expect(new Set(slugs(out))).toEqual(new Set(slugs(singleExperiences)))
      expect(out).toHaveLength(singleExperiences.length)
    }
  })

  test('the rest run nearest-first from the requested tour', () => {
    const flamingos = 'nassau-tour-with-flamingos-and-fish-fry'
    const out = orderFeed(singleExperiences, flamingos)
    expect(slugify(out[0].title)).toBe(flamingos)
    // Measured as the feed measures: the routed drive between the tours' own sites (lib/drive-times).
    const minutes = out.slice(1).map((e) => minutesBetween(tourPoint(out[0]), tourPoint(e)))
    const known = minutes.filter((m): m is number => m !== null)
    expect(known).toEqual([...known].sort((a, b) => a - b))
    // Unknown drive times trail the known ones.
    const firstNull = minutes.indexOf(null)
    if (firstNull >= 0) expect(minutes.slice(firstNull).every((m) => m === null)).toBe(true)
    // Every tour runs from the town of our tour partner's one region (lib/drive-points), so none is a drive from
    // another, and the tie keeps the catalogue order.
    expect(minutes.every((m) => m === 0)).toBe(true)
    expect(out.slice(1)).toEqual(singleExperiences.filter((e) => e !== out[0]))
  })

  test('nearest first, ties in catalogue order, unknown drives last: on made-up drive times', async () => {
    // No two real tours are a drive apart, and there are three, so the order is
    // held to six made-up ones and made-up drives from the third's site to the
    // others': one 5 min away, two 20 min each, and two not measured.
    const tour = (id: number) => ({ ...singleExperiences[0], id, title: `Test tour ${id}`, destination: `Test place ${id}` }) as Experience
    const list = [951, 952, 953, 954, 955, 956].map(tour)
    const from = 'test:953'
    const made: Record<string, number | null> = { 'test:956': 5, 'test:954': 20, 'test:955': 20, 'test:951': null, 'test:952': null }
    vi.resetModules()
    vi.doMock('@/lib/drive-times', async (orig) => ({
      ...(await orig<typeof import('@/lib/drive-times')>()),
      tourPoint: (t: { id: number }) => `test:${t.id}`,
      minutesBetween: (a: string | null, b: string | null) => {
        if (a === b) return 0
        const other = a === from ? b : b === from ? a : null
        return other !== null && other in made ? made[other] : null
      },
    }))
    try {
      const { orderFeed: order } = await import('@/lib/reel-feed')
      expect(order(list, 'test-tour-953').map((e) => e.id)).toEqual([953, 956, 954, 955, 951, 952])
    } finally {
      vi.doUnmock('@/lib/drive-times')
      vi.resetModules()
    }
  })

  test('an unknown slug leaves the catalogue order alone', () => {
    expect(orderFeed(singleExperiences, 'nope')).toBe(singleExperiences)
  })

  test('is deterministic, so the server and the browser agree', () => {
    const a = slugs(orderFeed(singleExperiences, 'private-driver-for-half-a-day'))
    const b = slugs(orderFeed([...singleExperiences], 'private-driver-for-half-a-day'))
    expect(a[0]).toBe('private-driver-for-half-a-day')
    expect(a).toEqual(b)
  })
})

describe('closeTarget', () => {
  test.each([
    // Landed on the reel (an ad, a shared link): never Back, even after checkout and back.
    ['/experience/nassau-sightseeing-tour', 4, '/explore'],
    ['/experience/private-driver-for-half-a-day', 1, '/explore'],
    // Came from inside the site: Back returns them where they were.
    ['/', 3, 'back'],
    ['/explore', 2, 'back'],
    ['/checkout', 5, 'back'],
    // Nothing to go back to.
    ['/', 1, '/explore'],
    [null, 3, '/explore'],
  ] as const)('entry %s, history %i -> %s', (entry, length, want) => {
    expect(closeTarget(entry, length)).toBe(want)
  })
})

describe('tripDayLabel', () => {
  test('names the day in every time zone', () => {
    expect(tripDayLabel('2026-10-16')).toBe('Fri, Oct 16')
    expect(tripDayLabel('2027-03-07')).toBe('Sun, Mar 7')
  })
  test('refuses anything that is not a real date', () => {
    for (const bad of ['', '2027-02-30', '16/10/2026', 'tomorrow']) expect(tripDayLabel(bad)).toBeNull()
  })
})

describe('swapReason', () => {
  test('says how far and what booking it does', () => {
    expect(swapReason({ minutes: 44, nearest: 'Nassau' })).toBe('45 min from Nassau, so it replaces that day.')
  })
  test('says a drive over an hour the way the day total says time', () => {
    // No drive on the island is so long: made-up ones, which a tour on another island would have.
    expect(swapReason({ minutes: 74, nearest: 'Nassau' })).toBe('1 hr 15 min from Nassau, so it replaces that day.')
    expect(swapReason({ minutes: 193, nearest: 'Far Point' })).toBe('3 hrs 15 min from Far Point, so it replaces that day.')
  })
  test('says the day is full when that is why', () => {
    // Two of our partner's tours are never a drive apart: a day refused for its hours names no drive.
    expect(swapReason({ minutes: 0, nearest: 'Nassau', why: 'hours' })).toBe('Your day is full, so this replaces it.')
  })
  test('still explains itself without a drive time', () => {
    expect(swapReason({ minutes: null, nearest: null })).toMatch(/replaces/)
  })
})
