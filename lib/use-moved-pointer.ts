import { useRef } from 'react'

/**
 * Hover that follows only a mouse that moved, for a list that scrolls itself.
 *
 * The transfer quote's lists (components/transfers/PlacePicker, PlaceFinder) scroll the page to bring themselves into
 * view as they open, and scroll their rows as the arrow keys walk them. Either slides rows under a mouse that has not
 * moved, and browsers report that as the mouse entering the row now under it: Chrome with mouseover and mouseenter,
 * WebKit with a mousemove as well, all at the very same spot. A row that took the highlight on mouseenter took it from
 * the keyboard and from the row the box held: on a sister site's phone page the pickup opened with another airport lit
 * under the tap than the one the box held, and Enter took the wrong one.
 *
 * So a row listens to mousemove and asks `moved(e)`: true only when the mouse is somewhere new since the last
 * mousemove inside the box. The box records each position (`boxProps`, spread on the element around the input and
 * the list). React runs the row's handler before the box's, so the row compares against the previous position; leaving
 * the box forgets it, so the first move in from outside only records.
 */

type At = { clientX: number; clientY: number }

/** A mouse position as one comparable value. */
export const pointerKey = (e: At) => `${e.clientX},${e.clientY}`

/** True when a mousemove at `e` is a real move: the box has a last position, and this is somewhere else. */
export function pointerMoved(last: string | null, e: At): boolean {
  return last !== null && last !== pointerKey(e)
}

export function useMovedPointer() {
  const last = useRef<string | null>(null)
  return {
    /** For a row's onMouseMove: take the highlight only when this is true. */
    moved: (e: At) => pointerMoved(last.current, e),
    /** For the box around the input and its list. */
    boxProps: {
      onMouseMove: (e: At) => { last.current = pointerKey(e) },
      onMouseLeave: () => { last.current = null },
    },
  }
}
