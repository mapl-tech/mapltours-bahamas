import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { findFaults } from '../../scripts/check-built-patterns.mjs'

/**
 * Dec 24 2026: the production minifier folded `new RegExp` of a template of constants into a string and wrote its
 * `\b` as the backspace escape. The live IndexNow job's pattern matched nothing, while every test, run on the
 * unminified source, passed. scripts/check-built-patterns.mjs runs after every build (npm's postbuild) and fails it
 * when compiled code holds that fault. Each sample below is compiled code, character for character.
 */
describe('the after-build check for patterns the minifier corrupted', () => {
  test('it finds the fault exactly as the production build wrote it', () => {
    // From .next/server/app/api/indexnow/route.js on Dec 24 2026: an escaped backslash, then \b, twice.
    const corrupted = String.raw`let e=RegExp("<([a-zA-Z][\\w-]*)\\\b[^>]*\\sdata-index-ignore\\\b[^>]*>").exec(t);if(!e)break`
    expect(findFaults(corrupted)).toHaveLength(2)
  })

  test('a correct word boundary, in any form compiled code holds it, is left alone', () => {
    const fine = [
      String.raw`RegExp("\\b(NAS|LPIA)\\b","i")`, // a string holding \b
      String.raw`/<([a-zA-Z][\w-]*)\b[^>]*\sdata-index-ignore\b[^>]*>/`, // a regex literal
      'RegExp(`<(/?)${r}\\\\b[^>]*>`,"gi")', // a template left to be built when the code runs
      '"C:\\\\\\\\build"', // escaped backslashes before a word that starts with b
    ]
    for (const code of fine) expect(findFaults(code), code).toEqual([])
  })

  test('it runs after every build, so a corrupted build is never published', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts
    expect(scripts.build).toBe('next build')
    expect(scripts.postbuild).toBe('node scripts/check-built-patterns.mjs')
    expect(readFileSync('netlify.toml', 'utf8')).toMatch(/command = "npm run build"/)
  })
})
