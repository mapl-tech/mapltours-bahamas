/**
 * A signed-in guest's checkout starts from their account (Dec 17 2026): the email they signed in with and the name on it,
 * into contact fields that are still empty. Never over anything typed, and the page asks once, so a field the guest
 * clears stays clear.
 *
 * More than a courtesy. A booking joins an account by its email (app/api/profile/bookings), so one typed a letter wrong
 * never showed in the guest's trips, and its confirmation went to nobody.
 */
export interface AccountUser { email?: string | null; user_metadata?: Record<string, unknown> | null }

export function withAccountDetails<F extends { firstName: string; lastName: string; email: string }>(form: F, user: AccountUser | null | undefined): F {
  if (!user?.email) return form
  const known = user.user_metadata?.full_name ?? user.user_metadata?.name
  const [first = '', ...rest] = (typeof known === 'string' ? known : '').trim().split(/\s+/)
  // A name is one thing: half of it typed is the guest's own, and the account's other half would not belong to it.
  const named = !!(form.firstName.trim() || form.lastName.trim())
  return {
    ...form,
    email: form.email.trim() ? form.email : user.email,
    firstName: named ? form.firstName : first,
    lastName: named ? form.lastName : rest.join(' '),
  }
}
