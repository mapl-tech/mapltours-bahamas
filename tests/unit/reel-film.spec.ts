import { describe, expect, test } from 'vitest'
import { FILM_HIDDEN, FILM_HOST, FILM_SETTLE_S, FILM_STATE, filmEmbedSrc, filmStall, filmStep, readFilmMessage, type FilmView } from '@/lib/reel-film'
import { SITE_ORIGIN } from '@/lib/region'

const { PLAYING, PAUSED, BUFFERING, ENDED, UNSTARTED, CUED } = FILM_STATE

/** Feeds the rule a run of the player's reports, as the reel does, and returns every view. */
function run(start: number, reports: Array<[number, number]>, view: FilmView = FILM_HIDDEN, end: number | null = null) {
  const views: Array<FilmView & { seekTo?: number }> = []
  for (const [state, time] of reports) {
    const out = filmStep(view, { state, time }, start, FILM_SETTLE_S, end)
    view = out.view
    views.push({ ...out.view, ...(out.seekTo !== undefined ? { seekTo: out.seekTo } : {}) })
  }
  return views
}

describe('the film address: a reel, not a YouTube page', () => {
  test("YouTube's privacy-enhanced player, muted, inline, looping, with its own controls off and the start past the title card", () => {
    const url = new URL(filmEmbedSrc('Wgn9HYDNTyo', 5, { autoplay: true, origin: SITE_ORIGIN }))
    expect(url.origin).toBe(FILM_HOST)
    expect(url.origin).toBe('https://www.youtube-nocookie.com')
    expect(url.pathname).toBe('/embed/Wgn9HYDNTyo')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      enablejsapi: '1', origin: SITE_ORIGIN,
      autoplay: '1', mute: '1', playsinline: '1',
      loop: '1', playlist: 'Wgn9HYDNTyo',
      controls: '0', rel: '0', iv_load_policy: '3', disablekb: '1', modestbranding: '1', fs: '0',
      start: '5',
    })
    // Never cc_load_policy: in the URL it turned captions ON (the reel switches them off through the API).
    expect(url.searchParams.has('cc_load_policy')).toBe(false)
  })

  test('only the reel on screen autoplays; a neighbour loads and waits', () => {
    const near = new URL(filmEmbedSrc('Wgn9HYDNTyo', 5, { autoplay: false, origin: SITE_ORIGIN }))
    expect(near.searchParams.get('autoplay')).toBe('0')
  })
})

describe('what the reel shows of its film (filmStep)', () => {
  test("the photo stays until the film has played FILM_SETTLE_S seconds past its start, when YouTube's buttons have gone", () => {
    // YouTube hides its buttons after 3 s of playback (measured 2.7 to 3.05 s over eleven films).
    expect(FILM_SETTLE_S).toBeGreaterThanOrEqual(3.5)
    const v = run(5, [[UNSTARTED, 0], [BUFFERING, 5], [PLAYING, 5], [PLAYING, 7], [PLAYING, 8.99], [PLAYING, 9.01], [PLAYING, 12]])
    expect(v.map((x) => x.shown)).toEqual([false, false, false, false, false, true, true])
    expect(v[2].showAt).toBe(5 + FILM_SETTLE_S)
  })

  test('a film the player never starts (blocked, offline, autoplay refused) keeps its photo', () => {
    expect(run(5, [[UNSTARTED, 0], [CUED, 0], [BUFFERING, 0], [CUED, 0]]).some((x) => x.shown)).toBe(false)
    expect(run(5, []).length).toBe(0)
  })

  test('a loop starts the film again at 0, title card and all: the photo covers it and the reel goes back to the start', () => {
    // Measured: a one-film playlist restarts at 0, not at `start`.
    const shown = run(5, [[PLAYING, 5], [PLAYING, 9.5]]).at(-1)!
    expect(shown.shown).toBe(true)
    const v = run(5, [[ENDED, 120.1], [UNSTARTED, 0], [BUFFERING, 0], [PLAYING, 0.05], [BUFFERING, 5], [PLAYING, 5.01], [PLAYING, 8.9], [PLAYING, 9.1]], shown)
    expect(v.map((x) => x.shown)).toEqual([false, false, false, false, false, false, false, true])
    expect(v[3].seekTo).toBe(5)
    // Never a frame before the start point on show.
    expect(v.filter((x) => x.seekTo !== undefined)).toHaveLength(1)
  })

  test('a film with an end goes back to its start there, under the photo, as at a loop', () => {
    // The chosen stretch ends before a closing card, a posed group photo or a guide talking to the camera.
    const reports: Array<[number, number]> = [[PLAYING, 5], [PLAYING, 9.5], [PLAYING, 59.7], [PLAYING, 60], [PLAYING, 60.2], [BUFFERING, 5], [PLAYING, 5.05], [PLAYING, 8.9], [PLAYING, 9.1]]
    const v = run(5, reports, FILM_HIDDEN, 60)
    expect(v.map((x) => x.shown)).toEqual([false, true, true, false, false, false, false, false, true])
    expect(v[3].seekTo).toBe(5)
    // A report still past the end (the seek not yet done) seeks again: never a frame from the end on.
    expect(v[4].seekTo).toBe(5)
    expect(v.filter((x, i) => x.shown && reports[i][1] >= 60)).toHaveLength(0)
    // The photo covers the jump for FILM_SETTLE_S seconds, as at a loop.
    expect(v[3].showAt).toBe(5 + FILM_SETTLE_S)
  })

  test('without an end the film plays to its own end, and a loop still comes back to the start', () => {
    const v = run(5, [[PLAYING, 5], [PLAYING, 9.5], [PLAYING, 300]])
    expect(v.map((x) => x.seekTo)).toEqual([undefined, undefined, undefined])
    expect(v.at(-1)!.shown).toBe(true)
    expect(filmStep(v.at(-1)!, { state: PLAYING, time: 0.1 }, 5).seekTo).toBe(5)
  })

  test('a film with no title card (start 0) loops without a seek', () => {
    const v = run(0, [[PLAYING, 0.05], [PLAYING, 4.1]])
    expect(v.map((x) => x.seekTo)).toEqual([undefined, undefined])
    expect(v.at(-1)!.shown).toBe(true)
  })

  test("a pause brings the photo back over YouTube's play button, and a resumed film waits out the buttons again", () => {
    const playing = run(5, [[PLAYING, 5], [PLAYING, 9.5]]).at(-1)!
    const v = run(5, [[PAUSED, 12], [PLAYING, 12.1], [PLAYING, 15.9], [PLAYING, 16.2]], playing)
    expect(v.map((x) => x.shown)).toEqual([false, false, false, true])
  })

  test('a short stall keeps the picture; a long one (filmStall) covers the spinner, and the film is back as soon as it plays', () => {
    const playing = run(5, [[PLAYING, 5], [PLAYING, 9.5]]).at(-1)!
    const stalled = filmStep(playing, { state: BUFFERING, time: 20 }, 5).view
    expect(stalled.shown).toBe(true)
    const covered = filmStall(stalled)
    expect(covered.shown).toBe(false)
    expect(filmStep(covered, { state: PLAYING, time: 20.1 }, 5).view.shown).toBe(true)
    // A stall before the film ever showed changes nothing.
    expect(filmStall(FILM_HIDDEN)).toBe(FILM_HIDDEN)
  })
})

describe("the player's messages (readFilmMessage)", () => {
  test("reads the state and the clock from YouTube's JSON, and nothing else", () => {
    expect(readFilmMessage('{"event":"infoDelivery","info":{"playerState":1,"currentTime":9.2,"duration":120}}')).toEqual({ event: 'infoDelivery', state: 1, time: 9.2 })
    expect(readFilmMessage('{"event":"infoDelivery","info":{"currentTime":9.4}}')).toEqual({ event: 'infoDelivery', time: 9.4 })
    expect(readFilmMessage('{"event":"onStateChange","info":2}')).toEqual({ event: 'onStateChange', state: 2 })
    expect(readFilmMessage('{"event":"onReady","info":null}')).toEqual({ event: 'onReady' })
    expect(readFilmMessage('{"event":"initialDelivery","info":{"playerState":-1,"currentTime":0}}')).toEqual({ event: 'initialDelivery', state: -1, time: 0 })
    for (const junk of ['not json', '{}', '[]', 42, null, undefined, { event: 7 }]) expect(readFilmMessage(junk)).toBeNull()
  })
})
