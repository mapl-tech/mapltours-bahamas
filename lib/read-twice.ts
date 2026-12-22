/**
 * Ask the database something that decides what happens next, and once more when it does not answer.
 *
 * supabase-js hands an error back instead of throwing it, so to code that takes only `data` a database that did not
 * answer looks exactly like one with nothing in it. Both checkouts forgot the gift card they were holding that way, told
 * a guest their reward was in use somewhere else, and wrote two emails about a trip with no trip in them; the
 * confirmation page told guests who had paid that their booking could not be found (Dec 21 2026, with each outside call
 * failed in turn).
 *
 * One more try answers nearly all of them. When it does not, whoever asked must say so and decide nothing: the answer is
 * handed back as it came, `error` beside `data`, and `no-silent-reads.spec` refuses a money-path read that takes the one
 * and not the other.
 */
export async function readTwice<R extends { error: { message: string } | null }>(read: () => PromiseLike<R>): Promise<R> {
  const first = await read()
  return first.error ? await read() : first
}
