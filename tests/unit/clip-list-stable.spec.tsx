import { describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'

// No database here, as on a page whose clips have not loaded or could not be read.
vi.mock('../../lib/supabase/client', () => ({ createClient: () => ({ from: () => { throw new Error('no database in this test') } }) }))
import { useApprovedClips, useExperienceVideos } from '../../lib/tour-videos'

/**
 * A tour page's feed is built from the approved clips. Until they arrive, or when they cannot be read, the hooks give an
 * empty list, and it must be the same one every time: a fresh [] on every render is a new list to the feed, which was
 * rebuilt on every render, and its two effects that keep the reel on screen then undid each other for ever at the first
 * swipe to the next tour ("Maximum update depth exceeded"): the page crashed to "We hit an unexpected error" (found
 * Dec 21 2026, on every tour page wherever the clips could not be read).
 */
describe('an empty clip list is one list, not a new one at every render', () => {
  test('the reel feed and the tour gallery both hand back the same empty list', () => {
    const seen: { clips: boolean; videos: boolean }[] = []
    function Probe() {
      seen.push({
        clips: useApprovedClips().clips === useApprovedClips().clips,
        videos: useExperienceVideos(201).videos === useExperienceVideos(202).videos,
      })
      return null
    }
    renderToStaticMarkup(<Probe />)
    expect(seen).toEqual([{ clips: true, videos: true }])
  })

  test('the reel stays on screen by which reels are in the feed, never by the list having been rebuilt', () => {
    const src = readFileSync('components/ExperienceDetail.tsx', 'utf8')
    expect(src).toContain("const feedKeys = entries.map((e) => e.key).join('|')")
    const anchor = src.slice(src.indexOf('const activeTourKey = useRef<string | null>(null)'), src.indexOf('activeTourKey.current = `tour-${entry.exp.id}`'))
    expect(anchor).toMatch(/setActiveIndex\(idx\)\s*\/\/ eslint-disable-next-line react-hooks\/exhaustive-deps\s*\}, \[feedKeys\]\)/)
  })
})
