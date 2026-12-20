import { describe, test, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BRAND } from '../../lib/region'

/**
 * The brand is written in full wherever guests, drivers or the team read it:
 * "MAPL Tours Bahamas" on this site (lib/region BRAND). Never "MAPL Tours"
 * alone: the family has three sites, and the bare name says none of them.
 *
 * This scans the source that ships (app, components, emails, lib, netlify and
 * the sign-in emails) for a bare "MAPL Tours", ignoring comments, and compares
 * each file with a short list of documented exceptions. It fails both ways: a
 * new bare mention fails, and so does an exception that no longer exists, so
 * the list cannot go stale. The sister brands' full names pass here; where
 * they may stand is tests/unit/no-sister-copy.spec.ts's.
 */

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const DIRS = ['app', 'components', 'emails', 'lib', 'netlify', 'supabase/templates']

/**
 * What is allowed to stay, and why. Each entry is the number of bare mentions
 * the file is expected to hold, not a pattern, so a second one still fails.
 */
const EXCEPTIONS: Record<string, { count: number; why: string }> = {
  // The gift card's art sets the lockup over two elements: "MAPL Tours" with "Bahamas" in the next one.
  'components/GiftCardsView.tsx': { count: 1, why: 'stacked logo lockup, "Bahamas" is the next element' },
  // The journal's own name, the family's. Renaming it changes page titles and structured data: owner's call.
  'lib/seo-copy.ts': { count: 1, why: 'the journal is named "The MAPL Tours Journal": BLOG_NAME' },
  'components/BlogIndex.tsx': { count: 1, why: 'the journal is named "The MAPL Tours Journal"' },
  'app/blog/[slug]/page.tsx': { count: 2, why: 'the journal is named "The MAPL Tours Journal"; the author line names the brand in full' },
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, name.name)
    if (name.isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|mjs|html|json)$/.test(name.name)) out.push(p)
  }
  return out
}

/** Source with block comments (JS, CSS and JSX) and whole-line // comments removed, whitespace collapsed. */
function copyOf(file: string): string {
  const src = fs.readFileSync(file, 'utf8')
    .replace(/(^|[\s{])\/\*[\s\S]*?\*\//g, '$1')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n')
  return src.replace(/\s+/g, ' ')
}

// "MAPL Tours Limited" is the registered company, not a shortened brand: the
// Terms and the Privacy Policy name it. Footers on the site and in emails stay
// "MAPL Tours Bahamas".
const BARE = /MAPL Tours(?! Bahamas)(?! Jamaica)(?! Dominican Republic)(?! Inc)(?! Limited)/g

const found: Record<string, number> = {}
for (const dir of DIRS) {
  for (const file of walk(path.join(ROOT, dir))) {
    const n = (copyOf(file).match(BARE) ?? []).length
    if (n > 0) found[path.relative(ROOT, file)] = n
  }
}

describe('the brand name is written in full', () => {
  test('no bare "MAPL Tours" outside the documented exceptions', () => {
    const wrong = Object.entries(found)
      .filter(([f, n]) => EXCEPTIONS[f]?.count !== n)
      .map(([f, n]) => `${f}: ${n} bare "MAPL Tours" (allowed: ${EXCEPTIONS[f]?.count ?? 0}). Write "${BRAND}".`)
    expect(wrong).toEqual([])
  })

  test('every documented exception still exists', () => {
    const stale = Object.keys(EXCEPTIONS)
      .filter((f) => !found[f])
      .map((f) => `${f}: no bare mention left, remove it from EXCEPTIONS`)
    expect(stale).toEqual([])
  })

  test('the scan really reads the source it claims to', () => {
    // A scanner that finds nothing anywhere would pass the tests above for the wrong reason.
    const files = DIRS.flatMap((d) => walk(path.join(ROOT, d)))
    expect(files.length).toBeGreaterThan(200)
    const withBrand = files.filter((f) => /MAPL Tours Bahamas|\bBRAND\b/.test(copyOf(f)))
    expect(withBrand.length).toBeGreaterThan(30)
    expect('Book with MAPL Tours today'.match(BARE)).toHaveLength(1)
    expect('MAPL Tours Bahamas, the sister of MAPL Tours Jamaica and MAPL Tours Dominican Republic'.match(BARE)).toBeNull()
  })
})
