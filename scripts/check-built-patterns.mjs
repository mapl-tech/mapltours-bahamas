#!/usr/bin/env node
/**
 * After `next build` (npm's postbuild): fails the build when the production minifier has corrupted a pattern.
 *
 * Dec 24 2026: `new RegExp` of a template holding only constants was folded by the minifier into a string, with
 * the template's `\b` (a word boundary) written as the backspace escape. The live IndexNow job's pattern then
 * matched nothing, while every test, run on the unminified source, passed. In compiled code the fault reads as an
 * escaped backslash followed by `\b`, which nothing on this site means to write. A failed build is never published:
 * the live site keeps its last good deploy.
 *
 * Usage: node scripts/check-built-patterns.mjs [build folder, default .next]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** An escaped backslash then the backspace escape, with no backslash before it. */
const FAULT = /(?<!\\)\\\\\\b/g

/** Each place in compiled code where the fault stands, with a little of the code around it. */
export function findFaults(code) {
  const out = []
  for (const m of code.matchAll(FAULT)) out.push(code.slice(Math.max(0, m.index - 70), m.index + 30).replace(/\s+/g, ' '))
  return out
}

function* jsFiles(dir) {
  let names
  try { names = readdirSync(dir) } catch { return }
  for (const name of names) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* jsFiles(p)
    else if (name.endsWith('.js')) yield p
  }
}

function main() {
  const root = process.argv[2] || '.next'
  let files = 0
  const faults = []
  for (const dir of ['server', 'static']) {
    for (const file of jsFiles(join(root, dir))) {
      files++
      for (const where of findFaults(readFileSync(file, 'utf8'))) faults.push(`${file}: …${where}…`)
    }
  }
  if (!files) {
    console.error(`check-built-patterns: no compiled code under ${root}; run it after next build.`)
    process.exit(1)
  }
  if (faults.length) {
    console.error(`check-built-patterns: ${faults.length} pattern(s) corrupted by the minifier (a \\b written as a backspace).`)
    console.error('Write each as a regex literal, or build it from a value known only when the code runs:')
    for (const f of faults) console.error(`  ${f}`)
    process.exit(1)
  }
  console.log(`check-built-patterns: ${files} compiled files, no corrupted pattern.`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
