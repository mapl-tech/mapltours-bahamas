import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import BookingsDashboard from '@/components/admin/BookingsDashboard'
import { adminEntryHref } from '@/lib/admin-entry'
import { readTwice } from '@/lib/read-twice'

/**
 * Admin bookings + abandoned-cart dashboard.
 *
 * Server component: it confirms the caller is an admin (session cookie ->
 * user -> admins allowlist) BEFORE ever touching the service-role client, so
 * customer PII is never exposed to a non-admin. It fetches read-only and
 * hands the rows to a client component that owns the tabs + type filter.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** The bookings page: the .adm classes in app/globals.css, like every admin screen. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="adm-page">
      <div className="adm adm-wrap adm-wrap--wide">{children}</div>
    </div>
  )
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any

export default async function AdminBookingsPage({ searchParams }: { searchParams: { booking?: string | string[] } }) {
  const session = createClient()
  const { data: { user } } = await session.auth.getUser()
  // Signed out: the admin sign-in, which brings them back here (lib/admin-entry).
  if (!user) redirect(adminEntryHref('/admin/bookings'))

  // /admin/bookings?booking=<id> opens that booking; only a well-formed id is used.
  const wanted = typeof searchParams.booking === 'string' ? searchParams.booking : null
  const focusId = wanted && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wanted) ? wanted : null

  const svc = createServiceClient()
  const { data: adminRow } = await svc.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  // Not an admin: the sign-in says which account this is and offers another.
  if (!adminRow) redirect(adminEntryHref('/admin/bookings'))

  const { data: bookings, error } = await readTwice(() => svc
    .from('bookings')
    .select('*, booking_items(*)')
    .order('created_at', { ascending: false })
    .limit(300))
  // "No upcoming trips yet" is an answer, and this is not one.
  if (error) {
    console.error('[admin/bookings] read failed', error.message)
    return <Shell><h1 className="adm-h1">Bookings</h1><p className="adm-lead" role="alert">The bookings could not be read just now. Reload the page in a moment.</p></Shell>
  }

  return (
    <Shell>
      <BookingsDashboard bookings={(bookings ?? []) as Row[]} focusId={focusId} />
    </Shell>
  )
}
