/**
 * Refuses a deploy build while the site would publish something we may not
 * publish yet: a photo or video still awaiting its owner's permission, prices
 * our partner has not agreed, or a domain nobody has confirmed is ours.
 *
 * Why: the films cut from YouTube are used on this machine while permission is
 * asked for (the owner, Dec 20 2026: "feel free to use youtube video, we will
 * get permissions after"); the fares and tour prices were read on our
 * partner's public page and he has not confirmed them; and the site's address
 * is a stand-in, which every sign-in, email and canonical link points at.
 * Everything under public/ is served, used or not, so any pending file present
 * there blocks the deploy.
 *
 * Runs before `next build` (package.json prebuild). It refuses on Netlify
 * (NETLIFY=true, any deploy context) or when PARTNER_CHECK=strict; a local
 * build only warns, so the site can still be built and walked here.
 *
 * Clearing it: record the written permission in lib/partner-media.json
 * (licence "granted", with who and when); in lib/partner-status.json set each
 * rate card to "agreed" once the partner's own rates are on it, and
 * domain.confirmed to true once the domain is registered and is the one in
 * lib/region.ts SITE_HOST. Never edit the check.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const strict = process.env.NETLIFY === 'true' || process.env.PARTNER_CHECK === 'strict'

const problems = []

// 1. Partner media: every file under public/media/partners must be listed, and granted.
const manifestPath = path.join(ROOT, 'lib/partner-media.json')
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { files: [] }
const listed = new Map(manifest.files.map((f) => [f.file, f]))
const partnerDir = path.join(ROOT, 'public/media/partners')
function* walk(dir) {
  if (!fs.existsSync(dir)) return
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) yield* walk(p)
    else if (!e.name.startsWith('.')) yield p
  }
}
let pending = 0
let unlisted = 0
for (const abs of walk(partnerDir)) {
  const rel = '/' + path.relative(path.join(ROOT, 'public'), abs).split(path.sep).join('/')
  const entry = listed.get(rel)
  if (!entry) unlisted++
  else if (entry.licence !== 'granted') pending++
}
if (pending) problems.push(`${pending} partner media file(s) in public/media/partners are awaiting the partner's written permission (lib/partner-media.json).`)
if (unlisted) problems.push(`${unlisted} file(s) in public/media/partners are not in lib/partner-media.json, so nobody has recorded where they came from.`)

// 2. Rates: each partner's card must carry the partner's agreed rates, not samples.
const statusPath = path.join(ROOT, 'lib/partner-status.json')
const status = fs.existsSync(statusPath) ? JSON.parse(fs.readFileSync(statusPath, 'utf8')) : {}
for (const [card, s] of Object.entries(status.rates ?? {})) {
  if (s.state !== 'agreed') problems.push(`The ${card} rate card still has ${s.state} prices (${String(s.note).replace(/\.$/, '')}).`)
}

if (!status.rates?.rides || !status.rates?.tours) problems.push('lib/partner-status.json does not say whether the ride and tour prices are agreed.')

// 3. The domain: ours, and the one the code names.
const region = fs.readFileSync(path.join(ROOT, 'lib/region.ts'), 'utf8')
const siteHost = /export const SITE_HOST = '([^']+)'/.exec(region)?.[1]
if (!siteHost) problems.push('lib/region.ts names no SITE_HOST.')
else if (status.domain?.confirmed !== true) problems.push(`The domain ${siteHost} is not confirmed as ours (${String(status.domain?.note ?? 'lib/partner-status.json `domain`').replace(/\.$/, '')}).`)
else if (status.domain.host !== siteHost) problems.push(`The confirmed domain is ${status.domain.host}, and lib/region.ts SITE_HOST is ${siteHost}.`)

if (problems.length) {
  const head = strict ? 'Deploy refused: this build would publish what we may not publish yet.' : 'Partner check (local build, so only a warning):'
  console[strict ? 'error' : 'warn'](`\n${head}\n${problems.map((p) => `  - ${p}`).join('\n')}\n`)
  if (strict) process.exit(1)
} else {
  console.log('Partner check: media licensed, rates agreed, domain confirmed.')
}
