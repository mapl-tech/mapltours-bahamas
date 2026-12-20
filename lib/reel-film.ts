/**
 * A tour's film from our tour partner's YouTube channel, played as a reel
 * (Dec 5 2026): muted, inline, looping over the stretch chosen for it (its
 * start, and since Dec 10 2026 an end), filling the portrait frame, and never
 * showing YouTube's own player around it. The reel (components/ExperienceDetail)
 * covers the film with the tour's photo and lets the photo go only once the
 * player itself reports that the film has played far enough past its start; if
 * the film never starts (blocked, offline, autoplay refused) the photo stays.
 *
 * Pure: the address, the measured constants and the rule for what the reel
 * shows. Tested in tests/unit/reel-film.spec.ts.
 */

/** YouTube's privacy-enhanced player. */
export const FILM_HOST = 'https://www.youtube-nocookie.com'

/**
 * Seconds of film played behind the tour's photo before the photo gives way.
 * Whatever the parameters, YouTube draws its own title bar (the film's name
 * and the partner's channel), previous, pause and next buttons and a "More
 * videos" pill over a film as it starts, and hides them after 3 s of playback.
 * Measured on all 11 films at the reel's phone and desktop sizes (Dec 5 2026):
 * the player's ytp-autohide arrived 2.7 to 3.05 s of film after the start and
 * nothing came back in the 13 s after. The extra second covers the fade and
 * smaller players, which showed the buttons at 3.6 s.
 */
export const FILM_SETTLE_S = 4

/**
 * The player's states, as its API numbers them.
 */
export const FILM_STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const

/**
 * The embed address. Muted, inline, looping (YouTube loops a single film only
 * as a one-film playlist), with YouTube's controls, keyboard, full screen,
 * annotations and other channels' videos off, the JS API on so the reel can
 * hear the player's state, and `start` past the film's title card. Captions
 * are switched off through the API once the player is ready: in the URL,
 * cc_load_policy switched them ON (measured Dec 5 2026). `autoplay` only for
 * the reel on screen; a neighbour waits for the reel's play command.
 */
export function filmEmbedSrc(youtubeId: string, start: number, opts: { autoplay: boolean; origin: string }): string {
  const q = new URLSearchParams({
    enablejsapi: '1',
    origin: opts.origin,
    autoplay: opts.autoplay ? '1' : '0',
    mute: '1',
    playsinline: '1',
    loop: '1',
    playlist: youtubeId,
    controls: '0',
    rel: '0',
    iv_load_policy: '3',
    disablekb: '1',
    modestbranding: '1',
    fs: '0',
    start: String(start),
  })
  return `${FILM_HOST}/embed/${encodeURIComponent(youtubeId)}?${q.toString()}`
}

/**
 * What the reel shows of its film. `shown` is the film itself (the photo has
 * gone); `showAt` the second of film at which it may show while it plays;
 * `playing` the player's last state.
 */
export interface FilmView {
  shown: boolean
  showAt: number | null
  playing: boolean
}

/** Before the player has said anything: the photo. */
export const FILM_HIDDEN: FilmView = { shown: false, showAt: null, playing: false }

/**
 * One step of the rule, from the player's latest state and the film's clock
 * (both from its messages). Returns the next view, and `seekTo` when the film
 * is playing outside the stretch the reel shows:
 * - before its start: a loop starts the film again at 0, title card and all
 *   (measured: the one-film playlist restarts at 0, not at `start`);
 * - at or past its `end`, when it has one (Dec 10 2026): the second the
 *   chosen stretch stops, before a closing card, a posed group photo or a
 *   stretch of talk to camera. The reel goes back to the start there, as at a
 *   loop, and the photo covers the jump the same way.
 *
 * - Playing: the film shows once it has played FILM_SETTLE_S seconds past the
 *   point it started or resumed from, when YouTube's buttons have gone.
 * - Buffering: a short stall keeps the picture (filmStall hides a long one).
 * - Paused, ended, unstarted or cued: the photo, over YouTube's play button,
 *   end screen or a frame that is not moving.
 */
export function filmStep(
  view: FilmView,
  player: { state: number; time: number },
  start: number,
  settle: number = FILM_SETTLE_S,
  end: number | null = null,
): { view: FilmView; seekTo?: number } {
  const { state, time } = player
  if (state === FILM_STATE.PLAYING) {
    if (time < start - 0.5 || (end !== null && time >= end)) return { view: { shown: false, showAt: start + settle, playing: true }, seekTo: start }
    let showAt = view.showAt
    // Started, or resumed after a pause: YouTube draws its buttons again.
    if (!view.playing && !view.shown && showAt === null) showAt = Math.max(time, start) + settle
    const shown = view.shown || (showAt !== null && time >= showAt)
    return { view: { shown, showAt: shown ? null : showAt, playing: true } }
  }
  if (state === FILM_STATE.BUFFERING) return { view: { ...view, playing: false } }
  return { view: FILM_HIDDEN }
}

/**
 * A stall that went on (the reel's timer, FILM_STALL_MS): the photo covers
 * YouTube's spinner, and the film comes back as soon as it plays again (no
 * buttons follow a stall, so there is nothing to wait out).
 */
export function filmStall(view: FilmView): FilmView {
  return view.shown ? { shown: false, showAt: 0, playing: false } : view
}

/** How long a stall may last before the photo covers it. */
export const FILM_STALL_MS = 1200

/**
 * A message from the player, as the reel needs it: the event, and the state
 * and clock where it carries them. The player posts JSON strings; anything
 * else is not its message.
 */
export function readFilmMessage(data: unknown): { event: string; state?: number; time?: number } | null {
  let d: unknown = data
  if (typeof d === 'string') {
    try { d = JSON.parse(d) } catch { return null }
  }
  if (!d || typeof d !== 'object' || typeof (d as { event?: unknown }).event !== 'string') return null
  const { event, info } = d as { event: string; info?: unknown }
  if (event === 'onStateChange') return typeof info === 'number' ? { event, state: info } : { event }
  const o = info && typeof info === 'object' ? (info as { playerState?: unknown; currentTime?: unknown }) : {}
  return {
    event,
    ...(typeof o.playerState === 'number' ? { state: o.playerState } : {}),
    ...(typeof o.currentTime === 'number' ? { time: o.currentTime } : {}),
  }
}
