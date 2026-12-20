import { describe, expect, test } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { CLIP_COPIES_AUDIENCE, CLIP_COPIES_JOB } from '@/lib/clip-copies'
import { SITE_HOST, SITE_ORIGIN } from '@/lib/region'

/**
 * This site's scripts, workflows and functions never call either sister's site, and the clip job trusts no repository
 * but this site's own. A fork keeps its parents' addresses in exactly these files, where no page shows them: one of the
 * sisters once asked the other's clip route every 15 minutes, trusted its repository, and would have subscribed its
 * address to the payout webhook. Comments may name a sister; code may not.
 */
const ROOTS = ['scripts', '.github', 'netlify', 'netlify.toml', 'package.json', '.env.example']
const CODE = /\.(m?js|ts|mts|ya?ml|toml|sh|json|py|swift)$|\.env\.example$/

function walk(p: string, out: string[] = []): string[] {
  if (!fs.existsSync(p)) return out
  if (fs.statSync(p).isFile()) return CODE.test(p) ? [...out, p] : out
  for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.name !== 'node_modules') out = walk(path.join(p, e.name), out)
  return out
}

/** The code alone: block comments, and whole lines that are // or # comments, removed. */
function codeOf(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|#)/.test(line))
    .join('\n')
}

const SISTERS: [RegExp, string][] = [
  [/mapltours\.com/, 'MAPL Tours Jamaica\'s site'],
  [/mapltoursdr/, 'MAPL Tours Dominican Republic\'s site'],
  [/mapltours\.do\b/, 'its old address'],
  [/mapl-tech\/mapltours(?![-\w])/, 'Jamaica\'s repository'],
  [/mapl-tech\/mapltours-dr\b/, 'the Dominican repository'],
  [/mapltours(-dr)?\.netlify\.app/, 'a sister\'s Netlify site'],
  [/vtpbjgguqlwhypayklkr/, 'the Dominican database'],
  [/MAPL Tours (Jamaica|Dominican Republic)/, 'a sister by name'],
  [/America\/(Jamaica|Santo_Domingo)/, 'a sister\'s clock'],
  [/haiti-and-domrep|jamaica-latest/, 'a sister\'s island on the map'],
]
const files = ROOTS.flatMap((root) => walk(path.join(process.cwd(), root)))
const rel = (f: string) => path.relative(process.cwd(), f)

describe('no call to a sister site from this one', () => {
  test('there are scripts, a workflow and functions to check', () => {
    expect(files.some((f) => f.includes(`${path.sep}.github${path.sep}`))).toBe(true)
    expect(files.some((f) => f.includes(`${path.sep}functions${path.sep}`))).toBe(true)
    expect(files.length).toBeGreaterThan(20)
  })

  test('no script, workflow or function names a sister\'s address, repository, database, clock or map', () => {
    const hits = files.flatMap((f) => {
      const code = codeOf(fs.readFileSync(f, 'utf8'))
      return SISTERS.filter(([re]) => re.test(code)).map(([, what]) => `${rel(f)}: ${what}`)
    })
    expect(hits).toEqual([])
  })

  test('every function falls back to this site\'s own address, never another\'s', () => {
    const functions = files.filter((f) => f.includes(`${path.sep}functions${path.sep}`))
    expect(functions.length).toBeGreaterThan(5)
    for (const f of functions) {
      const hosts = Array.from(codeOf(fs.readFileSync(f, 'utf8')).matchAll(/https:\/\/([a-z0-9.-]+)/g), (m) => m[1])
      for (const h of hosts) expect(h, rel(f)).toBe(SITE_HOST)
    }
  })

  test('the clip job asks this site, and this site trusts its own repository or nobody', () => {
    expect(CLIP_COPIES_AUDIENCE).toBe(`${SITE_ORIGIN}/api/clip-copies`)
    const script = fs.readFileSync(path.join(process.cwd(), 'scripts/encode-tour-clips.mjs'), 'utf8')
    expect(script).toContain(`'${CLIP_COPIES_AUDIENCE}'`)
    const { repository, repositoryId, ownerId } = CLIP_COPIES_JOB
    // All three, or none: while the site has no repository of its own every token is refused (clip-copies.spec.ts).
    expect([repository, repositoryId, ownerId].filter((x) => x !== null).length % 3).toBe(0)
    if (repository) {
      expect(repository).not.toMatch(/^mapl-tech\/mapltours(-dr)?$/)
      // The Dominican repository's own id, which a rename would not change.
      expect(repositoryId).not.toBe('1494254205')
    } else {
      // Nobody to run it, so nothing runs: the schedule waits, or every run would fail four times an hour.
      const workflow = fs.readFileSync(path.join(process.cwd(), '.github/workflows/clip-copies.yml'), 'utf8')
      expect(codeOf(workflow)).not.toMatch(/\bschedule:/)
      expect(codeOf(workflow)).toMatch(/\bworkflow_dispatch:/)
    }
  })
})
