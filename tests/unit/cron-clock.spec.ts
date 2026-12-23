import { describe, test, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NASSAU, nassauHour } from '../../netlify/lib/nassau-clock.mjs'
import { TIME_ZONE } from '../../lib/region'
import { localHour } from '../../lib/local-time'

/**
 * Netlify schedules on UTC and Nassau's clock moves, so each daily job is scheduled at both UTC hours that can be its
 * own and acts at one. This walks every day of two years and holds every daily job to exactly one run a day (the clip
 * digest to its three), at the hour its file says, in Nassau.
 */

const DIR = join(process.cwd(), 'netlify/functions')
/** Functions Netlify runs on one of its own events, by their name, rather than on a clock. */
const EVENT_FUNCTIONS = ['deploy-succeeded']
const JOBS = readdirSync(DIR).filter((f) => f.endsWith('.mjs') && !EVENT_FUNCTIONS.includes(f.replace(/\.mjs$/, ''))).map((f) => {
  const src = readFileSync(join(DIR, f), 'utf8')
  return { name: f.replace(/\.mjs$/, ''), src, schedule: /schedule: '([^']+)'/.exec(src)?.[1] ?? '', hour: /export const HOUR = (\d+)/.exec(src)?.[1] }
})
const daily = JOBS.filter((j) => /^[\d,]+ [\d,]+ \* \* \*$/.test(j.schedule))

describe('the daily jobs keep Nassau time', () => {
  test('the functions and the site name the same zone', () => {
    expect(NASSAU).toBe(TIME_ZONE)
  })

  test('every job that runs at a set hour asks whose hour it is; the rest run every hour or oftener', () => {
    expect(daily.map((j) => j.name).sort()).toEqual([
      'clip-digest-cron', 'driver-payouts-cron', 'indexnow-cron', 'referral-digests-cron', 'referral-payouts-cron', 'review-request-cron', 'tour-upsell-cron', 'trip-tips-cron',
    ])
    for (const j of daily) {
      expect(j.hour, j.name).toBeDefined()
      expect(j.src, j.name).toContain(`notThisHour('${j.name}', HOUR)`)
    }
    for (const j of JOBS.filter((x) => !daily.includes(x))) expect(j.schedule, j.name).toMatch(/^(@hourly|\*\/\d+ \* \* \* \*)$/)
  })

  test('each acts once a day at its own hour, every day of two years, through four clock changes', () => {
    for (const j of daily) {
      const [mins, hours] = j.schedule.split(' ').slice(0, 2).map((x) => x.split(',').map(Number))
      for (let day = Date.UTC(2026, 11, 1); day < Date.UTC(2028, 11, 1); day += 86_400_000) {
        const acts = hours.flatMap((h) => mins.map((m) => day + h * 3_600_000 + m * 60_000)).filter((t) => nassauHour(new Date(t)) === Number(j.hour))
        expect(acts.length, `${j.name} ${new Date(day).toISOString()}`).toBe(mins.length)
        for (const t of acts) expect(localHour(t)).toBe(Number(j.hour))
      }
    }
  })
})
