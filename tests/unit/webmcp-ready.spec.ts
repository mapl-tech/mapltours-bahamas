import { describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TOOLS_READY_KEY, WEBMCP_WAIT_SCRIPT, markToolsReady, toolsHiddenOn, toolsOrNothing } from '@/lib/webmcp-ready'

/**
 * The site registers its WebMCP tools about a second after the load event, so an agent that read them the moment a
 * page opened found none (Dec 24 2026, the live site). Chrome 160's waitForToolsUntil(promise) lets the page say
 * they are coming; the call has to come early (the end of <head> or DOMContentLoaded, Chrome has not decided), so a
 * script in <head> makes it and WebMcpTools settles it once the tools are in. These run that script as a browser
 * would, against a stand-in document, location and window.
 */
function runHead(path: string, modelContext?: unknown) {
  const win: Record<string, unknown> = {}
  new Function('document', 'location', 'window', WEBMCP_WAIT_SCRIPT)({ modelContext }, { pathname: path }, win)
  return win
}

const flush = async () => { for (let i = 0; i < 3; i++) await Promise.resolve() }

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('telling browser agents to wait for the WebMCP tools', () => {
  test('a shopping page hands Chrome one pending promise, and markToolsReady settles it', async () => {
    const waitForToolsUntil = vi.fn()
    const win = runHead('/transfers', { waitForToolsUntil, registerTool() {} })
    expect(waitForToolsUntil).toHaveBeenCalledTimes(1)
    const promise = waitForToolsUntil.mock.calls[0][0] as Promise<unknown>
    expect(promise).toBeInstanceOf(Promise)
    let settled = false
    void promise.then(() => { settled = true })
    await flush()
    expect(settled).toBe(false)
    markToolsReady(win)
    await flush()
    expect(settled).toBe(true)
    // Mounted again after a client-side navigation: harmless.
    expect(() => markToolsReady(win)).not.toThrow()
  })

  test('every page that carries the tools asks agents to wait', () => {
    for (const path of ['/', '/transfers', '/explore', '/experience/nassau-sightseeing-tour', '/transfers/to/paradise-island', '/checkout', '/transfers/checkout', '/blog', '/gifts', '/login/help']) {
      const waitForToolsUntil = vi.fn()
      const win = runHead(path, { waitForToolsUntil })
      expect(waitForToolsUntil, path).toHaveBeenCalledTimes(1)
      expect(typeof win[TOOLS_READY_KEY], path).toBe('function')
    }
  })

  test('a page without tools never makes an agent wait', () => {
    for (const path of ['/login', '/admin', '/admin/bookings', '/driver', '/driver/login', '/referrals', '/referrals/login']) {
      const waitForToolsUntil = vi.fn()
      const win = runHead(path, { waitForToolsUntil })
      expect(waitForToolsUntil, path).not.toHaveBeenCalled()
      expect(win[TOOLS_READY_KEY], path).toBeUndefined()
    }
  })

  test('nothing happens without WebMCP, or in a Chrome without the method (159 and older), and nothing throws', () => {
    expect(() => runHead('/')).not.toThrow()
    expect(runHead('/')[TOOLS_READY_KEY]).toBeUndefined()
    expect(runHead('/', { registerTool() {} })[TOOLS_READY_KEY]).toBeUndefined()
    expect(() => runHead('/', { waitForToolsUntil() { throw new Error('refused') } })).not.toThrow()
    expect(() => markToolsReady({})).not.toThrow()
    expect(() => markToolsReady({ [TOOLS_READY_KEY]: () => { throw new Error('gone') } })).not.toThrow()
  })

  test('the pages without tools are the rule LayoutShell has always used', () => {
    const before = (p: string) => p === '/login' || p.startsWith('/admin') || p.startsWith('/driver') || p.startsWith('/referrals')
    for (const p of ['/', '/login', '/login/', '/loginx', '/admin', '/administrator', '/admin/refunds', '/driver', '/drivers', '/driver/login', '/referrals', '/referrals/login', '/experience/x', '/explore', '/transfers']) {
      expect(toolsHiddenOn(p), p).toBe(before(p))
    }
  })

  test('wired in: the script runs in <head> after the whitespace fix, LayoutShell shares the rule, WebMcpTools settles it', () => {
    const layout = read('app/layout.tsx')
    const head = layout.slice(layout.indexOf('<head>'), layout.indexOf('</head>'))
    const fixAt = head.indexOf('{{ __html: HEAD_WHITESPACE_FIX }}')
    const waitAt = head.indexOf('<script dangerouslySetInnerHTML={{ __html: WEBMCP_WAIT_SCRIPT }} />')
    expect(fixAt).toBeGreaterThan(-1)
    expect(waitAt).toBeGreaterThan(fixAt)
    expect(waitAt).toBeLessThan(head.indexOf('<JsonLd />'))

    expect(read('components/LayoutShell.tsx')).toContain('const hideTools = toolsHiddenOn(pathname)')

    const tools = read('components/WebMcpTools.tsx')
    expect(tools).toContain("if (!mc || typeof mc.registerTool !== 'function') { markToolsReady(); return }")
    expect(tools.indexOf('markToolsReady()', tools.indexOf('registerWebMcpTools(mc, tools, ac.signal)'))).toBeGreaterThan(-1)
  })
})

describe('a failed download of the tools never takes the page down', () => {
  // Since the origin trial every Chrome, 149 to 166, downloads the tools' code a second after load. Refused on a
  // production build (Dec 24 2026), the failure reached the root's error boundary: "Something broke on our end".
  test('it draws nothing, and an agent told to wait is let go', async () => {
    const win = runHead('/transfers', { waitForToolsUntil: vi.fn() })
    const done = vi.fn()
    win[TOOLS_READY_KEY] = done
    const mod = await toolsOrNothing(() => Promise.reject(new Error('ChunkLoadError: Loading chunk 395 failed.')), win)
    expect(done).toHaveBeenCalledTimes(1)
    const Draw = (mod as { default: () => unknown }).default
    expect(Draw()).toBeNull()
  })

  test('a good download is handed on as it came, and the wait is left to WebMcpTools', async () => {
    const done = vi.fn()
    const real = { default: () => null }
    expect(await toolsOrNothing(() => Promise.resolve(real), { [TOOLS_READY_KEY]: done })).toBe(real)
    expect(done).not.toHaveBeenCalled()
  })

  test('wired in: LayoutShell loads WebMcpTools through it', () => {
    expect(read('components/LayoutShell.tsx')).toContain(
      "const WebMcpTools = dynamic(() => toolsOrNothing(() => import('./WebMcpTools')), { ssr: false })",
    )
  })
})
