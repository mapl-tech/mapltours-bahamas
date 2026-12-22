import { describe, expect, test } from 'vitest'
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { experiences, mobileVideo, mobileHevcVideo, videoPoster, cardVideo } from '@/lib/experiences'
import { HERO_VIDEO_PHONE, HERO_VIDEO_PHONE_HEVC, HERO_POSTER_PHONE, HERO_POSTER, HERO_VIDEO_540, HERO_VIDEO_720, HERO_VIDEO_1080 } from '@/lib/images'

const pub = (p: string) => join(process.cwd(), 'public', p)

/**
 * Display width and height from an MP4's first track header, rounded: three
 * clips carry a pixel aspect a hair off square and read 719.86 wide. The phone
 * clips keep their moov box first, so it sits in the first 256 KB.
 */
function mp4Size(file: string): [number, number] {
  const buf = Buffer.alloc(256 * 1024)
  const fd = openSync(file, 'r')
  const n = readSync(fd, buf, 0, buf.length, 0)
  closeSync(fd)
  const i = buf.subarray(0, n).indexOf('tkhd')
  if (i < 0) return [0, 0]
  const at = i + 4 + (buf[i + 4] === 1 ? 88 : 76)
  return [Math.round(buf.readUInt32BE(at) / 65536), Math.round(buf.readUInt32BE(at + 4) / 65536)]
}

/** An MP4's length in seconds, from its movie header (first in the file: the index comes before the pictures). */
function mp4Seconds(file: string): number {
  const buf = Buffer.alloc(256 * 1024)
  const fd = openSync(file, 'r')
  const n = readSync(fd, buf, 0, buf.length, 0)
  closeSync(fd)
  const i = buf.subarray(0, n).indexOf('mvhd')
  if (i < 0) return 0
  const v1 = buf[i + 4] === 1
  const scale = buf.readUInt32BE(i + (v1 ? 24 : 16))
  const length = v1 ? Number(buf.readBigUInt64BE(i + 28)) : buf.readUInt32BE(i + 20)
  return length / scale
}
/** Whether the index (moov) comes before the pictures (mdat), so the player can start before the whole file has arrived. */
function indexFirst(file: string): boolean {
  const head = Buffer.alloc(64 * 1024)
  const fd = openSync(file, 'r')
  readSync(fd, head, 0, head.length, 0)
  closeSync(fd)
  const moov = head.indexOf('moov'), mdat = head.indexOf('mdat')
  return moov > 0 && (mdat < 0 || moov < mdat)
}

/**
 * The films' files: each tour's clip in four, and the home hero's seven. Those that look on disk are red until the films
 * arrive (public/media/partners).
 */
const tourClips = () => Array.from(new Set(experiences.map((e) => e.video).filter((v): v is string => !!v)))
/** Every tour's clip, all three or the test says so: an empty list would pass every check below. */
const allClips = () => {
  const clips = tourClips()
  expect(clips, 'each tour has a clip of its own').toHaveLength(experiences.length)
  return clips
}

describe('phone video derivatives', () => {
  test('every tour has one clip of its own, and the home hero is a film', () => {
    // One continuous take of real footage each, in its owner's shorts folder (lib/partner-media.json `shortOf`), shared
    // with no other tour; the hero is a montage of Nassau (tests/unit/hero-film.spec.ts).
    expect(experiences).toHaveLength(4)
    expect(tourClips()).toHaveLength(4)
    expect(tourClips().every((v) => /^\/media\/partners\/[a-z0-9-]+\/shorts\/[a-z0-9-]+\.mp4$/.test(v))).toBe(true)
    expect([HERO_VIDEO_PHONE, HERO_VIDEO_PHONE_HEVC, HERO_VIDEO_540, HERO_VIDEO_720, HERO_VIDEO_1080, HERO_POSTER_PHONE].every((f) => typeof f === 'string')).toBe(true)
  })

  test('the derivatives of a clip are found where the encoders write them', () => {
    // A made-up clip: the phone copy, its HEVC twin and the first-frame poster under m/, the desktop card crop under c/.
    const v = '/media/video/cable-beach-from-above.mp4'
    expect(mobileVideo(v)).toBe('/media/video/m/cable-beach-from-above.mp4')
    expect(mobileHevcVideo(v)).toBe('/media/video/m/cable-beach-from-above.hevc.mp4')
    expect(videoPoster(v)).toBe('/media/video/m/cable-beach-from-above.webp')
    expect(cardVideo(v)).toBe('/media/video/c/cable-beach-from-above.mp4')
    // Only a clip directly in /media/video is derived: a copy is never derived again.
    expect(mobileVideo(mobileVideo(v))).toBe(mobileVideo(v))
    expect(cardVideo(cardVideo(v))).toBe(cardVideo(v))
    expect(mobileHevcVideo('/media/video/m/cable-beach-from-above.mp4')).toBe('/media/video/m/cable-beach-from-above.mp4')
    // An owner's shorts folder keeps the same layout, so the deploy guard, which reads public/media/partners, holds
    // them until the owner agrees.
    const p = '/media/partners/adventures-for-two/shorts/marching-flamingos.mp4'
    expect(mobileVideo(p)).toBe('/media/partners/adventures-for-two/shorts/m/marching-flamingos.mp4')
    expect(mobileHevcVideo(p)).toBe('/media/partners/adventures-for-two/shorts/m/marching-flamingos.hevc.mp4')
    expect(videoPoster(p)).toBe('/media/partners/adventures-for-two/shorts/m/marching-flamingos.webp')
    expect(cardVideo(p)).toBe('/media/partners/adventures-for-two/shorts/c/marching-flamingos.mp4')
    expect(mobileVideo(mobileVideo(p))).toBe(mobileVideo(p))
    expect(mobileVideo('/media/partners/pixabay/cable-beach.webp')).toBe('/media/partners/pixabay/cable-beach.webp')
  })

  test('every clip has a 720x1280 phone version of 6 to 12 seconds, its smaller HEVC twin and a first-frame poster', () => {
    for (const v of allClips()) {
      expect(mobileVideo(v), v).not.toBe(v)
      expect(existsSync(pub(mobileVideo(v))), mobileVideo(v)).toBe(true)
      // The home rail (MobileShort) plays the HEVC twin alone wherever the
      // browser can, with no H.264 fallback, so a missing twin is a still card.
      expect(existsSync(pub(mobileHevcVideo(v))), mobileHevcVideo(v)).toBe(true)
      expect(existsSync(pub(videoPoster(v))), videoPoster(v)).toBe(true)
      expect(mp4Size(pub(mobileVideo(v))), mobileVideo(v)).toEqual([720, 1280])
      expect(mp4Size(pub(mobileHevcVideo(v))), mobileHevcVideo(v)).toEqual([720, 1280])
      for (const f of [mobileVideo(v), mobileHevcVideo(v)]) {
        expect(mp4Seconds(pub(f)), f).toBeGreaterThanOrEqual(6)
        expect(mp4Seconds(pub(f)), f).toBeLessThanOrEqual(12.1)
        expect(indexFirst(pub(f)), f).toBe(true)
      }
      // The twin is there to spare a phone's data: at least a tenth smaller, or it is not worth a second file.
      expect(statSync(pub(mobileHevcVideo(v))).size, mobileHevcVideo(v)).toBeLessThanOrEqual(statSync(pub(mobileVideo(v))).size * 0.9)
    }
  })

  test('every clip has a desktop card version, the card\'s own 4:3, ten seconds at most', () => {
    for (const v of allClips()) {
      expect(cardVideo(v), v).not.toBe(v)
      expect(existsSync(pub(cardVideo(v))), cardVideo(v)).toBe(true)
      expect(mp4Size(pub(cardVideo(v))), cardVideo(v)).toEqual([960, 720])
      expect(mp4Seconds(pub(cardVideo(v))), cardVideo(v)).toBeLessThanOrEqual(10.1)
      expect(indexFirst(pub(cardVideo(v))), cardVideo(v)).toBe(true)
    }
  })

  test('every home hero file the component can pick exists', () => {
    // A null film or phone still is one FeedView never picks (it plays a loop only when they are
    // set); the still it always shows must be on disk.
    const set = [HERO_VIDEO_PHONE, HERO_VIDEO_PHONE_HEVC, HERO_POSTER_PHONE, HERO_POSTER, HERO_VIDEO_540, HERO_VIDEO_720, HERO_VIDEO_1080].filter((f): f is string => f !== null)
    expect(set).toContain(HERO_POSTER)
    for (const f of set) {
      expect(existsSync(pub(f)), f).toBe(true)
    }
  })

  test('each hero film is the size FeedView picks it for, with its index first so iOS starts it inline', () => {
    // FeedView.HeroVideo: phones (up to 767px) the upright 2:3 cut, the shape of their hero box;
    // otherwise by width times pixel ratio, 540 up to 900, 720 up to 1600, then 1080.
    const sizes: Array<[string | null, [number, number]]> = [
      [HERO_VIDEO_PHONE, [720, 1080]], [HERO_VIDEO_PHONE_HEVC, [720, 1080]],
      [HERO_VIDEO_540, [960, 540]], [HERO_VIDEO_720, [1280, 720]], [HERO_VIDEO_1080, [1920, 1080]],
    ]
    for (const [f, size] of sizes) {
      expect(mp4Size(pub(f!)), f!).toEqual(size)
      expect(indexFirst(pub(f!)), f!).toBe(true)
      // One montage at every size: the same length, 14 to 17 seconds.
      expect(mp4Seconds(pub(f!)), f!).toBeGreaterThanOrEqual(13.9)
      expect(mp4Seconds(pub(f!)), f!).toBeLessThanOrEqual(17.1)
    }
    expect(statSync(pub(HERO_VIDEO_PHONE_HEVC!)).size).toBeLessThanOrEqual(statSync(pub(HERO_VIDEO_PHONE!)).size * 0.9)
  })

  test('helpers leave unknown paths alone', () => {
    expect(mobileVideo('/elsewhere/clip.mp4')).toBe('/elsewhere/clip.mp4')
    expect(cardVideo('/elsewhere/clip.mp4')).toBe('/elsewhere/clip.mp4')
  })
})
