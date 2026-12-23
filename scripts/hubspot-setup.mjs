/**
 * One-time HubSpot setup for this site's own portal: the custom contact properties the welcome popup's sign-up writes
 * (lib/welcome-lead `leadProperties`) and the one the booking sync writes on a new contact (`mapl_source`). Safe to run
 * again: a property that is already there answers 409 and is reported as such, and nothing is ever changed or removed.
 *
 *   node scripts/hubspot-setup.mjs
 *
 * Reads HUBSPOT_SERVICE_KEY from .env.local and prints no key. The three booking properties (mapl_bookings_total,
 * mapl_last_booking_at, mapl_booking_type) were made on Dec 22 2026 and are only checked here. The definitions are the
 * MAPL Tours Jamaica bio's (its scripts/hubspot-setup.mts), less the trip tips, which nothing on this site records yet.
 */
import fs from 'node:fs'

const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split('\n')
  .filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
const token = env.HUBSPOT_SERVICE_KEY
if (!token) { console.error('HUBSPOT_SERVICE_KEY is not in .env.local'); process.exit(1) }

export const LEAD_PROPERTIES = [
  { name: 'mapl_source', label: 'MAPL source', type: 'string', fieldType: 'text', description: 'Where the contact first came from: site popup, or booking.' },
  { name: 'mapl_coupon_code', label: 'MAPL coupon code', type: 'string', fieldType: 'text', description: 'The code they were sent.' },
  { name: 'mapl_capture', label: 'MAPL capture point', type: 'string', fieldType: 'text', description: 'Which form captured the address: popup-home, popup-explore or popup-transfers.' },
  { name: 'mapl_landing_page', label: 'MAPL landing page', type: 'string', fieldType: 'text', description: 'The page URL at capture, with its UTM tags.' },
  { name: 'mapl_utm_source', label: 'MAPL UTM source', type: 'string', fieldType: 'text' },
  { name: 'mapl_utm_medium', label: 'MAPL UTM medium', type: 'string', fieldType: 'text' },
  { name: 'mapl_utm_campaign', label: 'MAPL UTM campaign', type: 'string', fieldType: 'text' },
  { name: 'mapl_utm_content', label: 'MAPL UTM content', type: 'string', fieldType: 'text' },
  { name: 'mapl_lead_at', label: 'MAPL lead captured at', type: 'datetime', fieldType: 'date' },
  { name: 'mapl_country', label: 'MAPL country', type: 'string', fieldType: 'text', description: 'Visitor country at capture (ISO code from Netlify geo).' },
]
const BOOKING_PROPERTIES = ['mapl_bookings_total', 'mapl_last_booking_at', 'mapl_booking_type']
const GROUP = { name: 'mapl_tours', label: 'MAPL Tours Bahamas' }

async function call(method, path, body) {
  try {
    const r = await fetch(`https://api.hubapi.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    })
    const text = await r.text()
    let j = {}
    try { j = text ? JSON.parse(text) : {} } catch { j = {} }
    return { ok: r.ok, status: r.status, j }
  } catch (e) {
    return { ok: false, status: 0, j: { message: e instanceof Error ? e.message : String(e) } }
  }
}

let failed = false
const g = await call('POST', '/crm/v3/properties/contacts/groups', GROUP)
console.log(`${g.ok ? 'created' : g.status === 409 ? 'exists ' : 'FAILED '} group ${GROUP.name}${g.ok || g.status === 409 ? '' : `  ${g.status} ${String(g.j.message ?? '').slice(0, 160)}`}`)
if (!g.ok && g.status !== 409) failed = true
for (const p of LEAD_PROPERTIES) {
  const r = await call('POST', '/crm/v3/properties/contacts', { ...p, groupName: GROUP.name })
  const state = r.ok ? 'created' : r.status === 409 ? 'exists ' : 'FAILED '
  if (!r.ok && r.status !== 409) failed = true
  console.log(`${state} ${p.name}${r.ok || r.status === 409 ? '' : `  ${r.status} ${String(r.j.message ?? '').slice(0, 160)}`}`)
}
for (const name of BOOKING_PROPERTIES) {
  const r = await call('GET', `/crm/v3/properties/contacts/${name}`)
  if (!r.ok) failed = true
  console.log(`${r.ok ? 'there  ' : 'MISSING'} ${name}${r.ok ? '' : `  ${r.status}`}`)
}
if (failed) process.exit(2)
