/**
 * Netlify runs scheduled functions on UTC, and Nassau's clock moves against UTC twice a year (lib/local-time). So a
 * daily job is scheduled at both UTC hours that can be its hour in Nassau, one in winter and one in summer, and each
 * run asks here whether this is the one. The other ends there, having called nothing.
 *
 * The zone is typed here and in lib/region.ts only, because a function's bundle does not read the app's TypeScript;
 * tests/unit/cron-clock.spec.ts holds the two to each other and every daily job to its hour, every day of the year.
 */
export const NASSAU = 'America/Nassau'

export function nassauHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: NASSAU, hour: 'numeric', hourCycle: 'h23' }).format(now))
}

/** The answer of a run that came at the job's other hour: nothing was called. */
export function notThisHour(job, hour, now = new Date()) {
  if (nassauHour(now) === hour) return null
  console.log(`[${job}] not ${hour}:00 in Nassau yet or any more; the other run of the day does it`)
  return new Response(JSON.stringify({ skipped: 'not this hour in Nassau' }), { status: 200, headers: { 'content-type': 'application/json' } })
}
