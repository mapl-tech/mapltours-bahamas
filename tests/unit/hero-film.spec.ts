import { describe, expect, test } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { HERO_VIDEO_PHONE, HERO_VIDEO_PHONE_HEVC, HERO_POSTER_PHONE, HERO_POSTER, HERO_VIDEO_540, HERO_VIDEO_720, HERO_VIDEO_1080 } from '@/lib/images'
import partnerMedia from '../../lib/partner-media.json'

/**
 * The home hero: five shots of Nassau, calm and movement in turn (lib/images). Pixabay's films only, which are free to
 * use, so the first thing on the site waits for nobody's permission; each shot shows Nassau, New Providence or Paradise
 * Island and no other island, and its source and seconds are on record with every file.
 *
 * Red until the film arrives (public/media/partners/hero): lib/partner-media.json still lists the sister site's.
 */
interface Source { pixabayId?: number; id?: number; page?: string; source?: string; stretches?: { from: number; to: number }[]; stretch?: { from: number; to: number }; from?: number; to?: number; shot?: string; shows?: string }
interface Rec { file: string; hero?: boolean; owner: string; licence: string; licenceNote?: string; bytes: number; sha256: string; width: number; height: number; shows?: string; sources: Source[] }
const pub = (p: string) => join(process.cwd(), 'public', p)
const HERO = [HERO_VIDEO_1080, HERO_VIDEO_720, HERO_VIDEO_540, HERO_VIDEO_PHONE, HERO_VIDEO_PHONE_HEVC, HERO_POSTER, HERO_POSTER_PHONE] as string[]
const records = (partnerMedia as unknown as { files: Rec[] }).files.filter((f) => f.hero)

/** A shot's Pixabay film, by its number, however the record writes it. */
const filmOf = (s: Source): number => s.pixabayId ?? s.id ?? Number(/(\d{4,})/.exec(`${s.page ?? s.source ?? ''}`)?.[1])
/** The seconds of it the hero shows. */
const secondsOf = (s: Source): { from: number; to: number } => s.stretches?.[0] ?? s.stretch ?? { from: Number(s.from), to: Number(s.to) }

describe('the home hero', () => {
  test('seven files, named for Nassau, each under the deploy guard and listed byte for byte', () => {
    expect(HERO).toEqual(['nassau-1080.mp4', 'nassau-720.mp4', 'nassau-540.mp4', 'nassau-phone.mp4', 'nassau-phone.hevc.mp4', 'nassau.webp', 'nassau-phone.webp'].map((n) => `/media/partners/hero/${n}`))
    expect(existsSync(pub('media/partners/hero')), 'public/media/partners/hero').toBe(true)
    const onDisk = readdirSync(pub('media/partners/hero')).filter((n) => !n.startsWith('.')).map((n) => `/media/partners/hero/${n}`).sort()
    expect(onDisk).toEqual([...HERO].sort())
    expect(records.map((r) => r.file).sort()).toEqual(onDisk)
    for (const r of records) {
      expect(statSync(pub(r.file)).size, r.file).toBe(r.bytes)
      expect(createHash('sha256').update(readFileSync(pub(r.file))).digest('hex'), r.file).toBe(r.sha256)
    }
    // The stills are the films' first frames at the sizes their boxes draw (2560x1440, and 2:3 for a phone).
    const still = (f: string) => records.find((r) => r.file === f)!
    expect([still(HERO_POSTER).width, still(HERO_POSTER).height]).toEqual([2560, 1440])
    expect([still(HERO_POSTER_PHONE!).width, still(HERO_POSTER_PHONE!).height]).toEqual([960, 1440])
  })

  test('Pixabay\'s films alone, so nothing in it waits for a permission', () => {
    expect(records).toHaveLength(HERO.length)
    for (const r of records) {
      expect(r.licence, r.file).toBe('granted')
      expect(r.licenceNote, r.file).toMatch(/Pixabay Content License/)
      expect(JSON.stringify(r.sources), r.file).not.toMatch(/youtube|instagram|adobe/i)
    }
  })

  test('five shots, each a stretch of a film of its own, the same five in every file', () => {
    expect(records).toHaveLength(HERO.length)
    const films = (r: Rec) => r.sources.map(filmOf)
    for (const r of records) {
      expect(r.sources, r.file).toHaveLength(5)
      expect(films(r).every((id) => Number.isInteger(id) && id > 1000), `${r.file}: ${films(r)}`).toBe(true)
      expect(new Set(films(r)).size, `${r.file}: a film used twice`).toBe(5)
      expect(films(r), r.file).toEqual(films(records[0]))
      for (const s of r.sources) {
        // A few seconds each (a slowed shot takes fewer of its film's): how long the whole runs is media-derivatives.spec's.
        const { from, to } = secondsOf(s)
        expect(from >= 0 && from < to && to - from <= 8, `${r.file}: ${filmOf(s)} ${from} to ${to}`).toBe(true)
      }
    }
  })

  test('no other island, no other country: what it shows is Nassau', () => {
    expect(records).toHaveLength(HERO.length)
    for (const r of records) {
      const words = [r.shows ?? '', ...r.sources.map((s) => s.shot ?? s.shows ?? '')].join(' ')
      expect(words, r.file).toMatch(/Nassau|Paradise Island|New Providence/)
      expect(words, r.file).not.toMatch(/Exuma|Eleuthera|Abaco|Bimini|Puerto Plata|Dominican|Jamaica|Damajagua/i)
    }
  })
})
