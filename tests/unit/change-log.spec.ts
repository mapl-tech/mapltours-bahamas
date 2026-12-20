import { describe, expect, test } from 'vitest'
import { changeLog } from '@/lib/dispatch-change-server'

/**
 * One read of dispatch_changes for the portal's cards and the dispatch page:
 * the newest change on each booking, and each ride's newest time change per
 * leg (who moved a pickup or a landing, when, and to what), which the times
 * record names (lib/ride-times). Made-up rows.
 */

type Row = Record<string, unknown>
function svc(rows: Row[], fail = false) {
  const reads: string[][] = []
  return {
    reads,
    from: () => {
      let ids: string[] = []
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.in = (_c: string, v: string[]) => { ids = v; reads.push(v); return q }
      q.order = () => q
      q.limit = () => q
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(fail
        ? { data: null, error: { message: 'boom' } }
        : { data: rows.filter((r) => ids.includes(String(r.booking_id))).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))), error: null }).then(ok)
      return q
    },
  }
}

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const rows: Row[] = [
  { id: 'c1', booking_id: A, kind: 'time', leg: 'departure', before: { at: '2026-12-08T11:00:00Z' }, after: { at: '2026-12-08T10:30:00Z' }, actor_label: 'Lee Grant', guest_email: 'automatic', created_at: '2026-11-27T15:00:00Z' },
  { id: 'c2', booking_id: A, kind: 'time', leg: 'departure', before: { at: '2026-12-08T10:30:00Z' }, after: { at: '2026-12-08T10:00:00Z' }, actor_label: 'MAPL Tours Bahamas', guest_email: 'sent', created_at: '2026-11-27T18:00:00Z' },
  { id: 'c3', booking_id: A, kind: 'driver', leg: null, before: { driver_name: 'Marcus Rolle' }, after: { driver_name: 'Sam Hill' }, actor_label: 'Lee Grant', guest_email: 'pending', created_at: '2026-11-28T09:00:00Z' },
  { id: 'c4', booking_id: A, kind: 'time', leg: 'arrival', before: { at: '2026-12-01T14:30:00Z' }, after: { at: '2026-12-01T15:45:00Z' }, actor_label: 'Lee Grant', guest_email: 'automatic', created_at: '2026-11-26T12:00:00Z' },
  { id: 'c5', booking_id: B, kind: 'tour_time', leg: null, before: { pickup_time: null }, after: { pickup_time: '08:30' }, actor_label: 'Lee Grant', guest_email: 'not_needed', created_at: '2026-11-25T12:00:00Z' },
]

describe('changeLog', () => {
  test('the newest change per booking, and the newest time change per leg', async () => {
    const { last, legEdits } = await changeLog(svc(rows), [A, B])
    expect(last[A]).toMatchObject({ kind: 'driver', changeId: 'c3', by: 'Lee Grant', open: true })
    expect(last[B]).toMatchObject({ kind: 'tour_time', text: 'Tour pickup set to 08:30', open: false })
    expect(legEdits[A]).toEqual({
      departure: { by: 'MAPL Tours Bahamas', savedAt: '2026-11-27T18:00:00Z', to: '2026-12-08T10:00:00Z' },
      arrival: { by: 'Lee Grant', savedAt: '2026-11-26T12:00:00Z', to: '2026-12-01T15:45:00Z' },
    })
    // A tour's pickup time is not a ride's leg.
    expect(legEdits[B]).toBeUndefined()
  })

  test('nothing to read, a failed read, and a hundred ids at a time', async () => {
    expect(await changeLog(svc(rows), [])).toEqual({ last: {}, legEdits: {} })
    expect(await changeLog(svc(rows, true), [A])).toEqual({ last: {}, legEdits: {} })
    const s = svc(rows)
    await changeLog(s, Array.from({ length: 250 }, (_, i) => `id-${i}`))
    expect(s.reads.map((r) => r.length)).toEqual([100, 100, 50])
  })
})
