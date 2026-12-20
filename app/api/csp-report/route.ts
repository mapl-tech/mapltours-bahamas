import { NextResponse } from 'next/server'

/**
 * Where browsers send violations of the report-only Content-Security-Policy (next.config.mjs, report-uri). Each
 * becomes one line in the function log: the directive, what was blocked and on which page, never the whole report
 * (it can carry a page's query string). It answers 204 and stores nothing. The policy blocks nothing yet; these lines
 * are how to know it is safe to enforce (see the comment over the header).
 */
export const dynamic = 'force-dynamic'

const MAX_BYTES = 16_384

type Report = Record<string, unknown>

function pathOf(url: unknown): string {
  if (typeof url !== 'string') return ''
  try { return new URL(url).pathname } catch { return url.slice(0, 120) }
}

function originOf(url: unknown): string {
  if (typeof url !== 'string') return ''
  if (!url.includes('://')) return url.slice(0, 60) // "inline", "eval", "data" and the like
  try { return new URL(url).origin } catch { return url.slice(0, 60) }
}

export async function POST(req: Request) {
  const length = Number(req.headers.get('content-length') ?? '0')
  if (length > MAX_BYTES) return new NextResponse(null, { status: 413 })
  let text = ''
  try { text = (await req.text()).slice(0, MAX_BYTES) } catch { return new NextResponse(null, { status: 204 }) }
  let reports: Report[] = []
  try {
    const parsed = JSON.parse(text) as unknown
    // report-uri sends { "csp-report": {...} }; the Reporting API sends [{ type, body: {...} }].
    if (Array.isArray(parsed)) reports = parsed.map((r) => ((r as Report)?.body ?? {}) as Report)
    else if (parsed && typeof parsed === 'object') reports = [((parsed as Report)['csp-report'] ?? parsed) as Report]
  } catch { /* not JSON: nothing to log */ }
  for (const r of reports.slice(0, 5)) {
    const directive = r['effective-directive'] ?? r['violated-directive'] ?? r.effectiveDirective ?? ''
    const blocked = originOf(r['blocked-uri'] ?? r.blockedURL)
    const page = pathOf(r['document-uri'] ?? r.documentURL)
    console.warn(`[csp] ${String(directive).slice(0, 40)} blocked ${blocked} on ${page}`)
  }
  return new NextResponse(null, { status: 204 })
}
