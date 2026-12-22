/**
 * The arithmetic of a row that never ends (components/DestinationRail): one real list with identical copies either
 * side, in a sideways scroller. Positions are the scroller's scrollLeft.
 *
 *   home:  where the real list's first tile sits at the row's start edge.
 *   width: one list and the gap after it, the distance from a tile to its own copy.
 *   pitch: one tile and its gap.
 *
 * A whole list over looks exactly the same, so moving the row by `width` changes nothing on screen: that is how it
 * goes round without ever running out of copies.
 */

/**
 * Where a row at rest is moved to: back by whole lists once the real list has left the view altogether, and not
 * before, so a tile a guest or a screen reader has just brought on screen is never taken away.
 */
export function restingPlace(x: number, home: number, width: number, view: number): number {
  if (!(width > 0) || !Number.isFinite(x)) return x
  while (x >= home + width) x -= width
  while (x + view <= home) x += width
  return x
}

/**
 * One press of Previous (-1) or Next (1). Counted from where the last press is still heading (`aim`), so quick presses
 * each count, and landing a tile square at the edge. From rest, the row first jumps a whole list (`from`, the same
 * picture) so the landing stays on the real list and the copies never run out under the arrows.
 */
export function arrowStep(x: number, aim: number | null, home: number, width: number, pitch: number, dir: 1 | -1): { from: number; to: number } {
  if (!(pitch > 0)) return { from: x, to: x }
  let from = x
  let to = home + (Math.round(((aim ?? x) - home) / pitch) + dir) * pitch
  if (aim === null && width > 0) {
    const shift = to >= home + width ? -width : to < home ? width : 0
    from += shift
    to += shift
  }
  return { from, to }
}

/** Which tile of the real list (0 to n - 1) is nearest the row's start edge, wherever the row stands. */
export function tileAtEdge(x: number, home: number, pitch: number, n: number): number {
  if (!(pitch > 0) || !(n > 0)) return 0
  return ((Math.round((x - home) / pitch) % n) + n) % n
}
