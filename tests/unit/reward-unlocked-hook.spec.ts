import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

/**
 * Supabase tells us once that a guest has earned 5% off (app/api/hooks/reward-unlocked). A mail server that said no was
 * answered "sent", and the guest never heard of it (Dec 21 2026).
 */
const ctx = vi.hoisted(() => ({ mail: [] as { dedupe?: string; timeoutMs?: number; to: unknown; subject: string }[], answers: [] as { ok: boolean; error?: string }[], user: null as unknown }))
vi.mock('@/lib/email/send', () => ({ sendEmail: async (m: never) => { ctx.mail.push(m); return ctx.answers.shift() ?? { ok: true, id: 'em' } } }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ auth: { admin: { getUserById: async () => ({ data: { user: ctx.user }, error: null }) } } }) }))
import { POST } from '@/app/api/hooks/reward-unlocked/route'

const record = { id: 'rw-1', user_id: 'u-1', kind: 'video_upload_5pct', percent: 5, milestone: 5, code: 'CLIPS5', status: 'available', expires_at: null, created_at: '2026-12-21T12:00:00Z' }
const send = async (over: Record<string, unknown> = {}, secret: string | null = 'the-secret', type = 'INSERT') => {
  const res = await POST(new Request('https://site.test/api/hooks/reward-unlocked', { method: 'POST', headers: secret ? { 'x-supabase-secret': secret } : {}, body: JSON.stringify({ type, table: 'user_rewards', record: { ...record, ...over }, old_record: null }) }))
  return [res.status, await res.json()]
}
const was = process.env.SUPABASE_WEBHOOK_SECRET
beforeEach(() => {
  process.env.SUPABASE_WEBHOOK_SECRET = 'the-secret'
  ctx.mail.length = 0
  ctx.answers.length = 0
  ctx.user = { email: 'guest@example.com', user_metadata: { full_name: 'Ana Lee' } }
  for (const m of ['error', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => { if (was === undefined) delete process.env.SUPABASE_WEBHOOK_SECRET; else process.env.SUPABASE_WEBHOOK_SECRET = was; vi.restoreAllMocks() })

describe('a reward the guest has just earned', () => {
  test('one email, to them', async () => {
    expect(await send()).toEqual([200, { ok: true, sent: 'reward_unlocked' }])
    expect(ctx.mail).toEqual([expect.objectContaining({ to: 'guest@example.com', dedupe: 'reward-unlocked/rw-1', subject: expect.stringContaining('5% off') })])
  })

  test('the mail server says no: asked once more under the same name, inside the five seconds Supabase waits', async () => {
    ctx.answers.push({ ok: false, error: 'timeout' })
    expect(await send()).toEqual([200, { ok: true, sent: 'reward_unlocked' }])
    expect(ctx.mail.map((m) => m.dedupe)).toEqual(['reward-unlocked/rw-1', 'reward-unlocked/rw-1'])
    expect(ctx.mail.reduce((t, m) => t + (m.timeoutMs ?? 99_999), 0)).toBeLessThan(5_000)
  })

  test('and still no: it is never said to have been sent', async () => {
    ctx.answers.push({ ok: false, error: 'down' }, { ok: false, error: 'down' })
    expect(await send()).toEqual([500, { ok: false, error: 'not_sent' }])
  })

  test('nobody else can set it off, and nothing is sent for a reward that is used, or for a change to one', async () => {
    expect((await send({}, null))[0]).toBe(401)
    expect((await send({}, 'wrong'))[0]).toBe(401)
    delete process.env.SUPABASE_WEBHOOK_SECRET
    expect((await send({}, null))[0]).toBe(401)
    process.env.SUPABASE_WEBHOOK_SECRET = 'the-secret'
    await send({ status: 'used' })
    await send({}, 'the-secret', 'UPDATE')
    ctx.user = null
    expect(await send()).toEqual([200, { skipped: 'no_recipient_email' }])
    expect(ctx.mail).toEqual([])
  })
})
