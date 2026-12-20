import { describe, test, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { POST } from '@/app/api/csp-report/route'
import { SITE_ORIGIN } from '@/lib/region'

/** The report-only policy reports to /api/csp-report, which logs one short line per violation and stores nothing. */
afterEach(() => vi.restoreAllMocks())

const post = (body: string, type = 'application/csp-report') =>
  POST(new Request(`${SITE_ORIGIN}/api/csp-report`, { method: 'POST', headers: { 'content-type': type, 'content-length': String(body.length) }, body }))

describe('/api/csp-report', () => {
  test('a classic report: 204 and one line naming the directive, the blocked origin and the page path, no query', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res = await post(JSON.stringify({ 'csp-report': { 'document-uri': `${SITE_ORIGIN}/transfers?email=a@b.c`, 'effective-directive': 'script-src', 'blocked-uri': 'https://evil.example/x.js?token=1' } }))
    expect(res.status).toBe(204)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toBe('[csp] script-src blocked https://evil.example on /transfers')
  })

  test('Reporting API batches are read too, at most five lines', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const batch = Array.from({ length: 9 }, () => ({ type: 'csp-violation', body: { documentURL: `${SITE_ORIGIN}/`, effectiveDirective: 'img-src', blockedURL: 'inline' } }))
    expect((await post(JSON.stringify(batch), 'application/reports+json')).status).toBe(204)
    expect(warn).toHaveBeenCalledTimes(5)
  })

  test('junk and oversized bodies never throw', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await post('not json')).status).toBe(204)
    expect((await post('x'.repeat(20_000))).status).toBe(413)
  })

  test('the policy names the endpoint and no longer carries frame-ancestors (ignored in report-only; X-Frame-Options covers it)', () => {
    const config = readFileSync('next.config.mjs', 'utf8')
    expect(config).toContain("'report-uri /api/csp-report'")
    expect(config).not.toMatch(/"frame-ancestors/)
    expect(config).toMatch(/X-Frame-Options', value: 'DENY'/)
  })
})
