import { NextResponse } from 'next/server'
import { createClient as createServerSupabase } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { parseDriverFields } from '@/lib/drivers'
import { DRIVER_ROLE_COLS } from '@/lib/driver-access-server'
import { commitEdit, planEdit, retireBlock } from '@/lib/driver-edit-server'
import { BRAND } from '@/lib/region'

/**
 * The saved drivers (table `drivers`, migration 041). Admins only, checked
 * before the service-role client is touched, as every admin desk.
 *
 *   GET                                   every driver, working ones first
 *   POST  { name, whatsapp, vehicle, colour, plate, email?, role? }   add one
 *   PATCH { id, mode: 'plan', ...the same fields }
 *   PATCH { id, mode: 'commit', ...the same fields, planKey, notify?: 'send' | 'skip' }
 *   PATCH { id, action: 'retire' | 'restore' }
 *
 * A change of details is reviewed before it is saved
 * (lib/driver-edit-server), as in the driver portal: every ride still ahead
 * that carries the old details moves with the driver, and its guest hears as
 * the review said. A driver with rides still ahead is not retired.
 *
 * role (migration 043): 'driver' or 'fleet_manager'. Only here
 * is anyone made a fleet manager; the driver portal adds regular drivers only
 * (app/api/driver/drivers). The email is also the address the driver signs in
 * to the portal with (lib/driver-access), so two working drivers may not share
 * one either.
 *
 * A booking keeps its own copy of its driver's details (driver_* columns):
 * an edit moves only the rides still ahead that carry the old details, so
 * past rides keep what their guests were told. Two working drivers may not
 * share a name (payouts and the console know a
 * booking's driver by name); the database's unique index backs that up.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Postgres unique_violation: another working driver already has the name. */
const DUPLICATE = '23505'

async function requireAdmin() {
  const session = createServerSupabase()
  const { data: { user } } = await session.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) }
  const svc = createServiceClient()
  const { data: adminRow } = await svc.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!adminRow) return { error: NextResponse.json({ error: 'forbidden' }, { status: 403 }) }
  return { svc, actor: { email: (user.email ?? '').toLowerCase(), label: BRAND } }
}

/** The edit answers say `message`; this desk reads `error` too. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const deskJson = (json: Record<string, any>) => (json.ok ? json : { ...json, error: json.message })

const nameTaken = (name: string) => `${name} is already on the list. Edit that driver instead, or retire them first.`
/** Which unique rule a 23505 broke: the working name, or the sign-in email. */
const emailClash = (err: { message?: string; details?: string } | null) => /email/i.test(`${err?.message ?? ''} ${err?.details ?? ''}`)
const EMAIL_TAKEN = 'Another working driver already signs in with that email.'
/** The role in a request: absent keeps the default (or the row's), anything but the two roles is refused. */
function roleOf(body: Record<string, unknown>): { ok: true; role?: 'driver' | 'fleet_manager' } | { ok: false } {
  if (body.role === undefined) return { ok: true }
  return body.role === 'driver' || body.role === 'fleet_manager' ? { ok: true, role: body.role } : { ok: false }
}

export async function GET() {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  const { data, error } = await gate.svc!.from('drivers').select(DRIVER_ROLE_COLS).order('active', { ascending: false }).order('name', { ascending: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ drivers: data ?? [] })
}

export async function POST(req: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const parsed = parseDriverFields(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, field: parsed.field }, { status: 400 })
  const role = roleOf(body)
  if (!role.ok) return NextResponse.json({ error: 'Choose a role: driver or fleet manager.', field: 'role' }, { status: 400 })
  const { data, error } = await gate.svc!.from('drivers').insert({ ...parsed.fields, role: role.role ?? 'driver', active: true }).select(DRIVER_ROLE_COLS).single()
  if (error) {
    if (error.code === DUPLICATE && emailClash(error)) return NextResponse.json({ error: EMAIL_TAKEN, field: 'email' }, { status: 409 })
    if (error.code === DUPLICATE) return NextResponse.json({ error: nameTaken(parsed.fields.name), field: 'name' }, { status: 409 })
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ driver: data })
}

export async function PATCH(req: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!body || !UUID.test(id)) return NextResponse.json({ error: 'bad driver id' }, { status: 400 })

  // A change of details: reviewed first, then saved with the rides that carry them.
  if (body.action !== 'retire' && body.action !== 'restore') {
    if (body.mode !== 'plan' && body.mode !== 'commit') {
      return NextResponse.json({ ok: false, code: 'reload', error: 'This page is out of date. Reload it, then make the change again. Nothing was saved.' }, { status: 409 })
    }
    const now = Date.now()
    const answer = body.mode === 'plan'
      ? await planEdit(gate.svc!, 'admin', body, now)
      : await commitEdit(gate.svc!, gate.actor!, 'admin', body, now)
    return NextResponse.json(deskJson(answer.json), { status: answer.status })
  }

  if (body.action === 'retire') {
    const { data: current, error: readErr } = await gate.svc!.from('drivers').select('name, active').eq('id', id).maybeSingle()
    if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 })
    if (!current) return NextResponse.json({ error: 'Driver not found.' }, { status: 404 })
    if (current.active) {
      const blocked = await retireBlock(gate.svc!, current.name, Date.now())
      if (blocked) return NextResponse.json(deskJson(blocked.json), { status: blocked.status })
    }
  }

  const { data, error } = await gate.svc!.from('drivers')
    .update({ active: body.action === 'restore', updated_at: new Date().toISOString() })
    .eq('id', id).select(DRIVER_ROLE_COLS).maybeSingle()
  if (error) {
    if (error.code === DUPLICATE && emailClash(error)) return NextResponse.json({ error: EMAIL_TAKEN, field: 'email' }, { status: 409 })
    if (error.code === DUPLICATE) return NextResponse.json({ error: 'Another working driver already has that name.', field: 'name' }, { status: 409 })
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Driver not found.' }, { status: 404 })
  return NextResponse.json({ driver: data })
}
