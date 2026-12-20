import { describe, test, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { INTERNAL_COOKIE, markCookie, markInAddress, markInCookie } from '../../lib/internal-traffic'
import { SITE_HOST } from '../../lib/region'

/**
 * The team's own browsers (lib/internal-traffic). `?mapl_internal=1` marks a
 * browser for a year and `=0` unmarks it; a marked browser loads no tags, the
 * site's own events skip it, and its bookings carry the opt-out flag that
 * keeps them from GA4 and Meta on the server.
 *
 * The mark must stop the tags, not label their hits: Google's tag sends each
 * page load's first page_view by itself before it reads the page's queue, so
 * that page_view never carries GA4's own `traffic_type` (measured).
 */
const src = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')

class Jar {
  store = new Map<string, string>()
  get cookie(): string { return Array.from(this.store, ([k, v]) => `${k}=${v}`).join('; ') }
  set cookie(v: string) {
    const [pair, ...attrs] = v.split(';').map((s) => s.trim())
    const i = pair.indexOf('=')
    const maxAge = attrs.map((a) => /^max-age=(-?\d+)$/i.exec(a)?.[1]).find((x) => x !== undefined)
    if (maxAge !== undefined && Number(maxAge) <= 0) this.store.delete(pair.slice(0, i))
    else this.store.set(pair.slice(0, i), pair.slice(i + 1))
  }
}

let jar: Jar
let location: { hostname: string; protocol: string; pathname: string; search: string }

/** A stubbed browser on the live site, its clock in New York (outside the cookie question's region). */
function browser(search = '') {
  jar = new Jar()
  location = { hostname: SITE_HOST, protocol: 'https:', pathname: '/', search }
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)) }, removeItem: (k: string) => { store.delete(k) } })
  vi.stubGlobal('document', jar)
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('window', { location, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true })
  vi.stubGlobal('Event', class { type: string; constructor(type: string) { this.type = type } })
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation((() => ({ resolvedOptions: () => ({ timeZone: 'America/New_York' }) })) as unknown as typeof Intl.DateTimeFormat)
}

async function load() {
  vi.resetModules()
  const consent = await import('../../lib/consent')
  const internal = await import('../../lib/internal-traffic')
  const attribution = await import('../../lib/attribution')
  return { consent, internal, attribution }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('reading the mark', () => {
  test('the address asks for it with =1, takes it off with =0, and says nothing otherwise', () => {
    expect(markInAddress('?mapl_internal=1')).toBe('on')
    expect(markInAddress('?utm_source=x&mapl_internal=0')).toBe('off')
    for (const s of ['', '?', '?mapl_internal', '?mapl_internal=', '?mapl_internal=2', '?mapl_internal=true', '?xmapl_internal=1', null, undefined]) {
      expect(markInAddress(s as string), String(s)).toBeNull()
    }
  })

  test('the cookie carries it only as its own name with the value 1', () => {
    expect(markInCookie('mapl_internal=1')).toBe(true)
    expect(markInCookie('_ga=GA1.1.1.2; mapl_internal=1; b=2')).toBe(true)
    for (const c of ['', 'mapl_internal=0', 'mapl_internal=10', 'xmapl_internal=1', 'a=mapl_internal=1x', null, undefined]) {
      expect(markInCookie(c as string), String(c)).toBe(false)
    }
  })

  test('the cookie lasts a year on the whole site, and the unmark removes it', () => {
    expect(INTERNAL_COOKIE).toBe('mapl_internal')
    expect(markCookie(true)).toBe('mapl_internal=1; Max-Age=31536000; Path=/; SameSite=Lax; Secure')
    expect(markCookie(false)).toBe('mapl_internal=; Max-Age=0; Path=/; SameSite=Lax; Secure')
  })
})

describe('in a browser', () => {
  test('nothing is marked on the server', async () => {
    const { internal } = await load()
    expect(internal.isInternalBrowser()).toBe(false)
    expect(() => internal.applyInternalMarkFromAddress()).not.toThrow()
  })

  test('=1 marks the browser for later pages, and =0 unmarks it on the visit that asks', async () => {
    browser('?mapl_internal=1')
    const { internal } = await load()
    expect(internal.isInternalBrowser()).toBe(true) // the visit that asks already counts
    internal.applyInternalMarkFromAddress()
    expect(jar.cookie).toBe('mapl_internal=1')
    location.search = ''
    expect(internal.isInternalBrowser()).toBe(true) // a later page, by the cookie
    location.search = '?mapl_internal=0'
    expect(internal.isInternalBrowser()).toBe(false)
    internal.applyInternalMarkFromAddress()
    expect(jar.cookie).toBe('')
    location.search = ''
    expect(internal.isInternalBrowser()).toBe(false)
  })

  test('a marked browser is not tracked, and its booking carries the opt-out flag the server reports skip', async () => {
    browser()
    let mods = await load()
    expect(mods.attribution.trackingOptedOut()).toBe(false) // outside the region, no signal: tracked
    jar.cookie = markCookie(true)
    mods = await load()
    expect(mods.attribution.trackingOptedOut()).toBe(true)
    expect(mods.attribution.getStoredAttribution()?.dnt).toBe('1')
    // What lib/ga4-server and lib/meta-capi do with that flag.
    expect(src('lib/ga4-server.ts')).toContain("if (attr.dnt === '1') return { skipped: 'visitor opted out of tracking' }")
    expect(src('lib/meta-capi.ts')).toContain("if (attr.dnt === '1') return { skipped: 'visitor opted out of tracking' }")
  })
})

describe('the tags', () => {
  const trackers = src('components/Trackers.tsx')

  test('never load in a marked browser: the mark is read on mount and on every page, and stops the one guard', () => {
    expect(trackers).toContain("const allowed = tracked && decision === 'allow' && !internal && trackersAllowedOn(pathname)")
    const reads = trackers.split('applyInternalMarkFromAddress()\n    setInternal(isInternalBrowser())').length - 1
    expect(reads).toBe(2)
  })

  test('the old label is gone: nothing sets traffic_type, which never reached the first page_view', () => {
    expect(trackers).not.toMatch(/traffic_type\s*:/)
    expect(trackers).not.toContain("gtag('set'")
    expect(trackers).not.toContain("document.cookie='mapl_internal")
  })
})
