/**
 * Whether a value is a UUID, the shape of every booking and gift card id in this site's database.
 *
 * Checked before an id that came from outside (a Stripe event's metadata) is looked up.
 * The family's sites may share one Stripe account, and this site's webhook then receives every payment
 * in it, and metadata it never wrote can name anything. Postgres refuses to compare a uuid column
 * with text that is not one ("invalid input syntax for type uuid"), and the webhook answers a database
 * error with a 500, which Stripe retries for three days. An id that is not a UUID cannot be one of
 * ours, so it is simply not found.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}
