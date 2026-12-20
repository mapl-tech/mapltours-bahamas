import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import DriverRoster from '@/components/admin/DriverRoster'
import { adminEntryHref } from '@/lib/admin-entry'

/**
 * Drivers: the saved drivers the dispatch console's dropdowns offer
 * (table `drivers`, migration 041). Server component: confirms the caller is
 * an admin before anything else, as every admin screen; the desk then reads
 * and writes through the admin-gated /api/admin/drivers.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="adm-page">
      <div className="adm adm-wrap">{children}</div>
    </div>
  )
}

export default async function AdminDriversPage() {
  const session = createClient()
  const { data: { user } } = await session.auth.getUser()
  // Signed out: the admin sign-in, which brings them back here (lib/admin-entry).
  if (!user) redirect(adminEntryHref('/admin/drivers'))
  const svc = createServiceClient()
  const { data: adminRow } = await svc.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  // Not an admin: the sign-in says which account this is and offers another.
  if (!adminRow) redirect(adminEntryHref('/admin/drivers'))
  return <Shell><DriverRoster /></Shell>
}
