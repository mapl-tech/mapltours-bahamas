import { describe, expect, test } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Two requests for one booking must never leave it with both sets of lines (migration 048, Dec 21 2026). A delete and an
 * insert in one function are not enough: overlapping, neither sees what the other has written, and the booking kept
 * both. Only a lock on the booking's row makes them take turns. No unit test can run Postgres, so this holds the words
 * of the newest definition; the race itself was measured on Postgres 17 (59 of 60 doubled before the lock, none after).
 */
const DIR = join(process.cwd(), 'supabase/migrations')
const START = 'create or replace function public.replace_booking_items('

/** The definition a database holds once every file has run: the last one, comments off. */
function newest(): { file: string; body: string } {
  const file = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().filter((f) => readFileSync(join(DIR, f), 'utf8').includes(START)).pop()!
  const sql = readFileSync(join(DIR, file), 'utf8')
  const from = sql.lastIndexOf(START)
  return { file, body: sql.slice(from, sql.indexOf('\n$$;', from)).replace(/--.*$/gm, '') }
}

describe('replace_booking_items', () => {
  const { file, body } = newest()

  test(`the newest definition (${file}) locks the booking before it touches a line`, () => {
    const lock = body.search(/perform\s+1\s+from\s+public\.bookings\s+where\s+id\s*=\s*p_booking_id\s+for\s+update\s*;/)
    expect(lock).toBeGreaterThan(-1)
    expect(lock).toBeLessThan(body.indexOf('delete from public.booking_items'))
    expect(lock).toBeLessThan(body.indexOf('insert into public.booking_items'))
  })

  test('and still writes every column the file before it wrote', () => {
    const columns = (sql: string) => /insert into public\.booking_items \(([^)]*)\)/.exec(sql)![1].split(',').map((c) => c.trim())
    const before = readFileSync(join(DIR, '047_unlisted_places.sql'), 'utf8')
    expect(columns(body)).toEqual(expect.arrayContaining(columns(before.slice(before.indexOf(START)))))
  })
})
