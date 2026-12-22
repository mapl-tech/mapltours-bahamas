#!/usr/bin/env node
/**
 * Creates and connects this site's own Supabase project, with the access token in .env.local
 * (SUPABASE_ACCESS_TOKEN, made at https://supabase.com/dashboard/account/tokens). The login and its free
 * organization are shared with the Dominican Republic site (the owner, Dec 22 2026: "yes, create the database in the
 * same Supabase login", then "Do what is free and best regarding the database"): an organization of its own was
 * asked for first, but the token could not make a project in it. The project is this site's own, so its guests and
 * bookings are never mixed with a sister site's: found by its name, and a sister's project is never read or written.
 *
 *   node scripts/setup-supabase.mjs
 *
 * Safe to run again: it finds the project by name, applies only the migrations not yet recorded, and rewrites
 * the same settings. It prints no secret: the database password and the API keys go only into .env.local.
 *
 * Steps: the project ("MAPL Tours Bahamas", us-east-1); every file in
 * supabase/migrations in order, each recorded in supabase_migrations.schema_migrations (the Supabase CLI's own
 * ledger); auth (site URL, the redirect addresses, email sign-in with confirmation); the API keys into .env.local;
 * then checks that every table, function and storage bucket the code uses exists, that row-level security is on
 * for every public table, and that the REST API answers with the anon key. (GO-LIVE.md, "The database".)
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ENV_FILE = path.join(ROOT, '.env.local')
const NAME = 'MAPL Tours Bahamas'
const REGION = 'us-east-1'
/** The sister sites' projects, by the SHA-256 of their references, so that neither is named here. */
const SISTERS = new Set([
  '7d8fe69f15adc19d003d4579a46255110225b30e19bbbdaf420346f785754fda',
  '55e6b61b7dcf9b0824425f93db0a09eb935d35783d9687f4dae1b554dfa709c4',
])
const isSister = (ref) => SISTERS.has(crypto.createHash('sha256').update(String(ref)).digest('hex'))
/** The one address in lib/region.ts, so a change of domain is made there alone. */
const HOST = /export const SITE_HOST = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'lib/region.ts'), 'utf8'))?.[1]
if (!HOST) throw new Error('lib/region.ts names no SITE_HOST')
const SITE = `https://${HOST}`
/** The Netlify site's name, for its own address and its previews' (NETLIFY_SITE_NAME in .env.local once it exists). */
const NETLIFY_SITE = () => env.NETLIFY_SITE_NAME || process.env.NETLIFY_SITE_NAME || ''
const API = 'https://api.supabase.com/v1'

function readEnv() {
  if (!fs.existsSync(ENV_FILE)) return {}
  const out = {}
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return out
}
function writeEnv(updates) {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter((l) => l.trim()) : []
  const keys = new Set(Object.keys(updates))
  const kept = lines.filter((l) => !keys.has(l.split('=')[0]))
  fs.writeFileSync(ENV_FILE, [...kept, ...Object.entries(updates).map(([k, v]) => `${k}=${v}`)].join('\n') + '\n')
  fs.chmodSync(ENV_FILE, 0o600)
}
const env = readEnv()
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN
if (!TOKEN) {
  console.error('No SUPABASE_ACCESS_TOKEN in .env.local. Make one in the Supabase login (https://supabase.com/dashboard/account/tokens) and add it as SUPABASE_ACCESS_TOKEN=... to .env.local.')
  process.exit(1)
}

async function api(method, p, body) {
  const res = await fetch(API + p, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { json = text }
  if (!res.ok) throw new Error(`${method} ${p}: HTTP ${res.status}: ${typeof json === 'string' ? json.slice(0, 400) : JSON.stringify(json).slice(0, 400)}`)
  return json
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 1. The organization: the login's own (shared, as above). And never a domain nobody has confirmed: sign-in codes are
// sent back to it.
const status = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib/partner-status.json'), 'utf8'))
if (status.domain?.confirmed !== true || status.domain.host !== HOST) {
  console.error(`The domain ${HOST} is not confirmed as ours (lib/partner-status.json). Register it, or put the right one in lib/region.ts, first: guests' sign-in codes are sent back to it.`)
  process.exit(1)
}
const projects = await api('GET', '/projects')
const orgs = await api('GET', '/organizations')
let org = env.SUPABASE_ORG_ID || process.env.SUPABASE_ORG_ID
if (!org) {
  if (orgs.length !== 1) {
    console.error(`The login has ${orgs.length} organizations; set SUPABASE_ORG_ID in .env.local to one of: ${orgs.map((o) => `${o.id} (${o.name})`).join(', ')}`)
    process.exit(1)
  }
  org = orgs[0].id
}

// 2. The project: found by its name, never a sister's, else created. The password is saved before the request, so
// it is never lost.
let project = projects.find((p) => p.name === NAME && !isSister(p.id ?? p.ref))
if (!project) {
  const password = crypto.randomBytes(30).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 40)
  writeEnv({ SUPABASE_DB_PASSWORD: password })
  project = await api('POST', '/projects', { name: NAME, organization_id: org, db_pass: password, region: REGION })
  console.log(`Created ${NAME} (${REGION}).`)
} else {
  console.log(`Found ${NAME}.`)
}
const ref = project.id ?? project.ref
if (isSister(ref)) throw new Error('refusing a sister site\'s project')
for (let i = 0; ; i++) {
  const p = await api('GET', `/projects/${ref}`)
  if (p.status === 'ACTIVE_HEALTHY') break
  if (i > 120) throw new Error(`project not ready after 10 minutes (status ${p.status})`)
  if (i % 6 === 0) console.log(`Waiting for the database (${p.status})...`)
  await sleep(5000)
}
const sql = (query) => api('POST', `/projects/${ref}/database/query`, { query })
// The query endpoint can answer before the database takes queries: retry the first one.
for (let i = 0; ; i++) {
  try { await sql('select 1'); break } catch (e) { if (i > 30) throw e; await sleep(5000) }
}

// 3. Migrations, in order, each recorded once.
await sql(`create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);`)
const done = new Set((await sql('select version from supabase_migrations.schema_migrations')).map((r) => r.version))
const dir = path.join(ROOT, 'supabase/migrations')
const files = fs.readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort()
let applied = 0
for (const f of files) {
  const version = f.split('_')[0]
  if (done.has(version)) continue
  process.stdout.write(`Applying ${f} ... `)
  try {
    await sql(fs.readFileSync(path.join(dir, f), 'utf8'))
  } catch (e) {
    console.log('FAILED')
    console.error(e.message)
    process.exit(1)
  }
  const name = f.replace(/^\d+_/, '').replace(/\.sql$/, '').replace(/'/g, "''")
  await sql(`insert into supabase_migrations.schema_migrations (version, name) values ('${version}', '${name}') on conflict (version) do nothing;`)
  applied++
  console.log('ok')
}
console.log(`Migrations: ${applied} applied now, ${files.length} in all.`)

// 4. Auth: the live site may sign in; email sign-in needs a confirmed address (a booking belongs to the account
// whose confirmed address it was made with, so an unconfirmed one would show a stranger's trips).
await api('PATCH', `/projects/${ref}/config/auth`, {
  site_url: SITE,
  // The live domain and its www, then the Netlify site and its previews once it exists. Only addresses we hold: a
  // return address on one anyone could register would hand them sign-in codes. No localhost: this project is the live
  // database.
  uri_allow_list: [`${SITE}/**`, `https://www.${HOST}/**`, ...(NETLIFY_SITE() ? [`https://${NETLIFY_SITE()}.netlify.app/**`, `https://*--${NETLIFY_SITE()}.netlify.app/**`] : [])].join(','),
  mailer_autoconfirm: false,
  external_email_enabled: true,
})
console.log('Auth: site URL, redirect addresses and email sign-in set.')

// The mail server: Resend's SMTP with a key that can only send, and only from this site's domain
// (SUPABASE_SMTP_RESEND_KEY in .env.local). With it Supabase mails any guest, not only its own team, and takes the
// branded emails below. 60 an hour across the project: room for a busy day, short of letting anyone flood an inbox.
if (env.SUPABASE_SMTP_RESEND_KEY) {
  await api('PATCH', `/projects/${ref}/config/auth`, {
    smtp_host: 'smtp.resend.com',
    smtp_port: '465',
    smtp_user: 'resend',
    smtp_pass: env.SUPABASE_SMTP_RESEND_KEY,
    smtp_admin_email: `contact@${HOST}`,
    smtp_sender_name: NAME,
    rate_limit_email_sent: 60,
  })
  console.log(`Auth: mail server set (Resend, sending as contact@${HOST}).`)
} else {
  console.log('Auth: no SUPABASE_SMTP_RESEND_KEY in .env.local, so no mail server is set (GO-LIVE.md).')
}

// The emails Supabase sends (sign-up confirmation, sign-in link, password reset) are the branded ones in
// supabase/templates, rendered from emails/AuthEmail.tsx by scripts/build-auth-emails.mts. Supabase takes them only
// from a project with its own mail server (a free project on its built-in mailer is refused), and that
// built-in mailer delivers to the Supabase team's addresses only, so the server is a launch step anyway
// (GO-LIVE.md). Until it is set, the emails wait and this run says so; once it is, the next run uploads them.
const TEMPLATES = path.join(ROOT, 'supabase/templates')
const authEmails = {}
if (fs.existsSync(path.join(TEMPLATES, 'subjects.json'))) {
  for (const [kind, subject] of Object.entries(JSON.parse(fs.readFileSync(path.join(TEMPLATES, 'subjects.json'), 'utf8')))) {
    authEmails[`mailer_subjects_${kind}`] = subject
    authEmails[`mailer_templates_${kind}_content`] = fs.readFileSync(path.join(TEMPLATES, `${kind}.html`), 'utf8')
  }
}
const mailServer = !!(await api('GET', `/projects/${ref}/config/auth`)).smtp_host
if (mailServer && Object.keys(authEmails).length) {
  // The emails say how long a link works (supabase/templates/meta.json): the project is set to match.
  const meta = JSON.parse(fs.readFileSync(path.join(TEMPLATES, 'meta.json'), 'utf8'))
  authEmails.mailer_otp_exp = meta.linkLifetimeSeconds
  await api('PATCH', `/projects/${ref}/config/auth`, authEmails)
  console.log(`Auth emails: ${(Object.keys(authEmails).length - 1) / 2} branded emails uploaded, links last ${authEmails.mailer_otp_exp / 3600} hour(s).`)
} else {
  console.log('Auth emails: waiting for the mail server (Supabase takes branded emails only once it is set; GO-LIVE.md). Run this again after setting it.')
}

// 5. Keys into .env.local, never printed. The legacy pair (anon, service_role) when the project has it, else the
// newer pair, chosen by TYPE: both newer keys are named "default", so choosing by name could put the secret key in
// NEXT_PUBLIC_SUPABASE_ANON_KEY, which ships to every browser. Each key is then checked for what it is.
const keys = await api('GET', `/projects/${ref}/api-keys?reveal=true`)
const legacy = (name) => keys.find((k) => k.name === name && (k.type ?? 'legacy') === 'legacy' && k.api_key)?.api_key
const ofType = (type) => keys.find((k) => k.type === type && k.api_key)?.api_key
const jwtRole = (k) => { try { return JSON.parse(Buffer.from(k.split('.')[1], 'base64url').toString()).role } catch { return null } }
const anon = legacy('anon') ?? ofType('publishable')
const service = legacy('service_role') ?? ofType('secret')
const anonIsPublic = !!anon && (anon.startsWith('sb_publishable_') || jwtRole(anon) === 'anon')
const serviceIsService = !!service && (service.startsWith('sb_secret_') || jwtRole(service) === 'service_role')
if (!anonIsPublic || !serviceIsService) {
  throw new Error(`API keys not usable (found: ${keys.map((k) => `${k.name}/${k.type ?? 'legacy'}`).join(', ')}); nothing written`)
}
const url = `https://${ref}.supabase.co`
writeEnv({
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
  SUPABASE_SERVICE_ROLE_KEY: service,
  SUPABASE_PROJECT_REF: ref,
  ...(env.NEXT_PUBLIC_SITE_URL ? {} : { NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' }),
  // The shared secret the two database webhooks send (app/api/hooks/*, header x-supabase-secret). Made once and
  // kept: the webhooks themselves are created at launch, pointing at the live site (GO-LIVE.md).
  ...(env.SUPABASE_WEBHOOK_SECRET ? {} : { SUPABASE_WEBHOOK_SECRET: crypto.randomBytes(32).toString('hex') }),
})
console.log('Keys written to .env.local.')

// 6. Checks: everything the code reads exists.
const codeFiles = []
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs)$/.test(e.name)) codeFiles.push(p) } }
for (const d of ['app', 'lib', 'components', 'netlify', 'scripts']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d))
const tables = new Set(), rpcs = new Set(), buckets = new Set()
for (const f of codeFiles) {
  const src = fs.readFileSync(f, 'utf8')
  for (const m of src.matchAll(/\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)/g)) tables.add(m[1])
  for (const m of src.matchAll(/\.rpc\(\s*['"]([a-z_][a-z0-9_]*)['"]/g)) rpcs.add(m[1])
  for (const m of src.matchAll(/storage\s*\.from\(\s*['"]([a-z0-9_-]+)['"]\s*\)/g)) buckets.add(m[1])
}
for (const b of buckets) tables.delete(b)
const haveTables = new Set((await sql(`select table_name from information_schema.tables where table_schema = 'public'
  union select table_name from information_schema.views where table_schema = 'public'`)).map((r) => r.table_name))
const haveFns = new Set((await sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`)).map((r) => r.proname))
const haveBuckets = new Set((await sql('select id from storage.buckets')).map((r) => r.id))
const noRls = (await sql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)).map((r) => r.relname)
const missingTables = [...tables].filter((t) => !haveTables.has(t)).sort()
const missingFns = [...rpcs].filter((r) => !haveFns.has(r)).sort()
const missingBuckets = [...buckets].filter((b) => !haveBuckets.has(b)).sort()
// The public key is accepted by the auth service; the service key reads a table through the REST API.
const authCheck = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: anon } })
const rest = await fetch(`${url}/rest/v1/bookings?select=id&limit=1`, { headers: { apikey: service, Authorization: `Bearer ${service}` } })
console.log(`Tables the code reads: ${tables.size} (${missingTables.length ? `MISSING: ${missingTables.join(', ')}` : 'all present'})`)
console.log(`Database functions the code calls: ${rpcs.size} (${missingFns.length ? `MISSING: ${missingFns.join(', ')}` : 'all present'})`)
console.log(`Storage buckets: ${buckets.size} (${missingBuckets.length ? `MISSING: ${missingBuckets.join(', ')}` : 'all present'})`)
console.log(`Row-level security: ${noRls.length ? `OFF on ${noRls.join(', ')}` : 'on for every public table'}`)
const authNow = await api('GET', `/projects/${ref}/config/auth`)
const unsaved = mailServer ? Object.entries(authEmails).filter(([k, v]) => authNow[k] !== v).map(([k]) => k) : []
console.log(`Public key at the auth service: HTTP ${authCheck.status}`)
console.log(`Service key reading bookings over REST: HTTP ${rest.status}`)
console.log(`Branded auth emails: ${!mailServer ? 'waiting for the mail server' : unsaved.length ? `NOT SAVED: ${unsaved.join(', ')}` : `${(Object.keys(authEmails).length - 1) / 2} saved as built`}`)
console.log(`Project: ${NAME}, ${url}`)
if (missingTables.length || missingFns.length || missingBuckets.length || noRls.length || !rest.ok || !authCheck.ok || unsaved.length) process.exit(2)
