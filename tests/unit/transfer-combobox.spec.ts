import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pointerKey, pointerMoved } from '../../lib/use-moved-pointer'

/**
 * The transfer quote's place boxes (components/transfers/PlacePicker, and PlaceFinder for a place off the card), from
 * a live walk of the sister site (Dec 12 2026): on a phone (WebKit, iPhone 13) the pickup opened with another airport
 * highlighted than the one in the box, and Enter took it. Two causes, measured in WebKit and Chrome:
 * - the list scrolls the page to bring itself into view as it opens, sliding rows under a mouse (or a tap) that has not
 *   moved, and the browser reports the row now under it as entered (WebKit adds a mousemove at the same spot); a row
 *   took the highlight on mouseenter. PlaceFinder did the same to Google's suggestions: the second lit, not the first;
 * - the highlight was never set from the box's value: it opened on whatever row was highlighted last.
 * The browser checks live in the session scratchpad (uifix/p1*.mjs); these pin the repairs.
 */

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('a mouse that has not moved does not take the highlight (lib/use-moved-pointer)', () => {
  test('a mousemove counts only when the box has a last position and this one is somewhere else', () => {
    expect(pointerKey({ clientX: 195, clientY: 467 })).toBe('195,467')
    // The first move in from outside the box only records.
    expect(pointerMoved(null, { clientX: 195, clientY: 467 })).toBe(false)
    // A row sliding under a still mouse: the same spot as the last mousemove (WebKit's own, after the scroll).
    expect(pointerMoved('195,467', { clientX: 195, clientY: 467 })).toBe(false)
    expect(pointerMoved('195,467', { clientX: 195, clientY: 468 })).toBe(true)
    expect(pointerMoved('195,467', { clientX: 200, clientY: 467 })).toBe(true)
  })

  test.each(['components/transfers/PlacePicker.tsx', 'components/transfers/PlaceFinder.tsx'])('%s: rows follow a moved mouse only, and the box records where it is', (file) => {
    const src = read(file)
    expect(src).toContain("import { useMovedPointer } from '@/lib/use-moved-pointer'")
    expect(src).toContain('const pointer = useMovedPointer()')
    expect(src).toContain('{...pointer.boxProps}')
    expect(src).toContain('onMouseMove={(e) => { if (pointer.moved(e) && i !== active) setActive(i) }}')
    expect(src).not.toMatch(/onMouseEnter=\{\(\) => setActive\(i\)\}/)
    expect(src).not.toMatch(/onPointerEnter=/)
  })
})

describe('the list opens on the row the box holds (PlacePicker)', () => {
  const src = read('components/transfers/PlacePicker.tsx')

  test('every way of opening it starts the highlight on the chosen row, or the first when nothing is chosen', () => {
    expect(src).toMatch(/const openList = \(\) => \{\s*if \(open\) return\s*const at = rows\.findIndex\(\(r\) => r\.id === value\)\s*setActive\(at >= 0 \? at : 0\)\s*setOpen\(true\)\s*\}/)
    expect(src).toContain('onFocus={openList}')
    expect(src).toContain('onClick={openList}')
    expect(src).toContain('if (!open) { openList(); return }')
    // Clearing the box opens it with nothing chosen: the first row.
    expect(src).toContain("onClick={() => { onChange(''); setQuery(''); setActive(0); setOpen(true) }}")
    // No other path opens the list on a stale highlight.
    expect(src.match(/setOpen\(true\)/g)?.length).toBe(4) // openList, typing, the clear button, an area card's browse
  })

  test('the chosen row is brought into view inside the list, and the open box still shows what it holds', () => {
    // On opening with nothing typed, the list (never the page) scrolls to the chosen row...
    expect(src).toContain('if (!open || query) return')
    expect(src).toContain('if (r.top < l.top) list.scrollTop -= l.top - r.top')
    expect(src).toContain('else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom')
    // ...and new words start the list from its top, where the highlight goes back to.
    expect(src).toMatch(/useEffect\(\(\) => \{\s*setActive\(0\)\s*if \(listRef\.current\) listRef\.current\.scrollTop = 0\s*\}, \[query\]\)/)
    expect(src).toContain('placeholder={open && chosenLabel ? chosenLabel : placeholderText}')
    // aria-activedescendant names the highlighted row, which is now the chosen one on opening.
    expect(src).toContain('aria-activedescendant={open && rows[active] ? `${listId}-opt-${active}` : undefined}')
    expect(src).toContain('aria-selected={i === active}')
  })
})
