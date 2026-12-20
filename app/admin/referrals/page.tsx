import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { composeAdminView } from '@/lib/referrals/ledger'
import { readLedger } from '@/lib/referrals/server'
import ReferralDesk from '@/components/admin/ReferralDesk'
import { adminEntryHref } from '@/lib/admin-entry'

/**
 * Referrals (lib/referrals, migration 045): the admin's desk. Server
 * component: confirms the caller is an admin before anything is read, as
 * every admin screen; the desk then writes through /api/admin/referrals.
 * No analytics tag runs here (lib/tracker-gate NO_TRACKER_PATHS).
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

export default async function AdminReferralsPage() {
  const { data: { user } } = await createClient().auth.getUser()
  // Signed out: the admin sign-in, which brings them back here (lib/admin-entry).
  if (!user) redirect(adminEntryHref('/admin/referrals'))
  const svc = createServiceClient()
  const { data: adminRow } = await svc.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  // Not an admin: the sign-in says which account this is and offers another.
  if (!adminRow) redirect(adminEntryHref('/admin/referrals'))
  let view
  try {
    view = composeAdminView(await readLedger(svc, { events: true }), Date.now())
  } catch (err) {
    console.error('[admin/referrals] read failed', err instanceof Error ? err.message : 'error')
    return <Shell><h1 className="adm-h1">Referrals</h1><p className="adm-lead">The referrals could not be read. If migration 045 has not been applied yet, apply it first, then reload.</p></Shell>
  }
  return <Shell><ReferralDesk initial={view} payoutsOn={process.env.REFERRAL_PAYOUTS_ENABLED === '1'} /></Shell>
}
