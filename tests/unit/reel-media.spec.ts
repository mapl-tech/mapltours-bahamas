import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { experiences, reelMedia, reelPhoto, reelPoster, videoPoster, type Experience } from '@/lib/experiences'
import { SITE_ORIGIN } from '@/lib/region'
import partnerMedia from '../../lib/partner-media.json'

/** lib/partner-media.json: every partner file and its size. */
const media = partnerMedia as { files: Array<{ file: string; tourPlanId?: number; width: number; height: number }> }
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const widthAsked = (url: string) => Number(new URL(url, SITE_ORIGIN).searchParams.get('w'))

/**
 * What a tour's reel shows (lib/experiences reelMedia): its own clip, starting at once on its own first frame; else its
 * film from the partner's YouTube channel played as a reel under its chosen photo (lib/reel-film,
 * tests/unit/reel-film.spec.ts); else its photo with nothing that plays. The reel once showed a source-less <video> on a
 * blurred slice of a banner, or YouTube's player with its previous, pause and next buttons over a film's title card.
 *
 * Every tour plays one continuous clip of real footage of its own (lib/partner-media.json `shortOf`,
 * tests/unit/jermaine-sheet.spec.ts): that test is red until the films arrive, and the reel shows the tour's photo until
 * then. None plays a YouTube film; how one would play is still held here, with a made-up one, and so is a tour with
 * neither.
 */
/** A made-up YouTube film for a tour: its id, and the second its footage starts (no end: it plays to its own). */
const FILM = { youtubeId: 'MadeUpFilm1', youtubeStart: 7, youtubeEnd: undefined }

describe("the reel: the tour's own clip, else its film, else its photo", () => {
  test('every tour plays a clip of its own at once, and none plays a film (with the films)', () => {
    expect(experiences.map((e) => e.id)).toEqual([201, 202, 203, 204])
    expect(experiences.filter((e) => e.youtubeId)).toEqual([])
    // The ride to the dolphins (204) too, since Dec 20 2026: a take of Blue Lagoon Island's dolphins from a guest's
    // film (owner: "find a video for the dolphine tour from youtube, we will ask for permission").
    expect(experiences.filter((e) => e.video).map((e) => e.id)).toEqual([201, 202, 203, 204])
    for (const e of experiences) {
      // Of the tour itself, never stock of the activity somewhere else: the reel opens on the clip's own first frame.
      expect(e.genericClip, e.title).toBeFalsy()
      expect(e.video, e.title).toMatch(/^\/media\/partners\/[a-z0-9-]+\/shorts\/[a-z0-9-]+\.mp4$/)
      expect(reelMedia(e), e.title).toEqual({ kind: 'clip', poster: videoPoster(e.video) })
    }
  })

  test('with no clip, its film; with no film either, its photo, held where the photo is held', () => {
    for (const e of experiences) {
      const bare: Experience = { ...e, video: '', youtubeId: undefined }
      const position = e.imagePosition ?? '50% 50%'
      expect(reelMedia(bare), e.title).toEqual({ kind: 'photo', src: reelPhoto(e), position })
      // A film with no end plays to its own end: no `end` at all, never a made-up one.
      const filmed = reelMedia({ ...bare, ...FILM })
      expect(filmed, e.title).toEqual({ kind: 'film', youtubeId: FILM.youtubeId, start: FILM.youtubeStart, photo: reelPhoto(e), position })
      expect(filmed, e.title).not.toHaveProperty('end')
    }
    // One with an end plays to it.
    expect(reelMedia({ ...experiences[0], video: '', ...FILM, youtubeEnd: 93 })).toMatchObject({ kind: 'film', start: 7, end: 93 })
    // The photo's own crop point, else the middle.
    const held = { ...experiences[0], video: '', imagePosition: '30% 40%' }
    expect(reelMedia(held)).toMatchObject({ kind: 'photo', position: '30% 40%' })
    expect(reelMedia({ ...held, ...FILM })).toMatchObject({ kind: 'film', position: '30% 40%' })
    expect(reelMedia({ ...held, ...FILM, imagePosition: undefined })).toMatchObject({ position: '50% 50%' })
  })

  test('a tour with a clip of its own plays it, on its first frame, or on its photo when the clip is stock footage', () => {
    // A made-up clip on a tour with no film: it plays on its own first frame, or on the tour's photo when the clip is
    // stock footage of the activity elsewhere (genericClip).
    const own = { ...experiences[0], youtubeId: undefined, video: '/media/partners/pixabay/shorts/made-up-clip.mp4' }
    expect(reelMedia(own)).toEqual({ kind: 'clip', poster: videoPoster(own.video) })
    expect(reelMedia({ ...own, genericClip: true })).toEqual({ kind: 'clip', poster: reelPhoto(own) })
    // With a film as well, the film plays and the clip is its cover, still and all.
    const both = { ...own, ...FILM }
    expect(reelMedia(both)).toMatchObject({ kind: 'film', youtubeId: FILM.youtubeId, cover: own.video, photo: videoPoster(own.video) })
  })

  test('the photo comes through the optimiser at its full size, and the page preloads that same request', () => {
    // The optimiser answers only the widths in next.config.mjs and never enlarges, so asking for
    // at least the widest tour photo's width is every pixel each file has. The reel used to ask
    // for 750: a 1400x535 photo came back 287px tall and was stretched to fill a phone.
    const deviceSizes = /deviceSizes:\s*\[([^\]]+)\]/.exec(src('next.config.mjs'))![1].split(',').map(Number)
    const photos = new Set(experiences.map((e) => e.image))
    const widths = media.files.filter((f) => photos.has(f.file)).map((f) => f.width)
    expect(widths, 'every tour\'s photo is on record with its size').toHaveLength(experiences.length)
    const widest = Math.max(...widths)
    for (const e of experiences) {
      const url = reelPhoto(e)
      expect(url.startsWith(`/_next/image?url=${encodeURIComponent(e.image)}&`), url).toBe(true)
      expect(deviceSizes, url).toContain(widthAsked(url))
      expect(widthAsked(url), url).toBeGreaterThanOrEqual(widest)
      // app/experience/[slug] preloads reelPoster: the same URL as the reel's photo, over a film too; a
      // tour with a clip of its own place preloads the clip's first frame instead (videoPoster).
      expect(reelPoster(e), e.title).toBe(e.video && !e.genericClip ? videoPoster(e.video) : url)
    }
  })

  test('the film plays only in the reel: the cards keep their photo (YouTube showed the partner\'s channel name there)', () => {
    for (const f of ['components/ExpCard.tsx', 'components/MobileShort.tsx']) {
      expect(src(f), f).not.toMatch(/youtube(-nocookie)?\.com|youtubeId|reel-film/)
    }
    const reel = src('components/ExperienceDetail.tsx')
    // Through lib/reel-film's address, never a YouTube URL typed in the component.
    expect(reel).not.toMatch(/youtube(-nocookie)?\.com\/embed/)
    expect(reel).toContain('filmEmbedSrc(')
  })

  test('the reel draws a play button only for something that plays, and a progress line only for a <video>', () => {
    const reel = src('components/ExperienceDetail.tsx')
    expect(reel).toContain("const playable = !!clip || media.kind === 'clip' || !!film")
    expect(reel).toContain("const hasVideoElement = !!clip || media.kind === 'clip'")
    expect(reel.match(/\{playable && \(/g)).toHaveLength(1)
    expect(reel.match(/\{hasVideoElement && \(/g)).toHaveLength(1)
  })
})
