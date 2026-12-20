import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import GiftCardDesk from '@/components/admin/GiftCardDesk'
import { adminEntryHref } from '@/lib/admin-entry'

/**
 * Gift-card support desk.
 *
 * Server component: confirms the caller is an admin (session cookie -> user ->
 * admins allowlist) BEFORE the service-role client is touched, mirroring
 * /admin/refunds. Gift codes are bearer instruments, so this page must never
 * render for anyone else.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** The gift cards page: the .adm classes in app/globals.css, like every admin screen. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="adm-page">
      <div className="adm adm-wrap">{children}</div>
    </div>
  )
}

export default async function AdminGiftCardsPage() {
  const session = createClient()
  const { data: { user } } = await session.auth.getUser()
  // Signed out: the admin sign-in, which brings them back here (lib/admin-entry).
  if (!user) redirect(adminEntryHref('/admin/gift-cards'))

  const svc = createServiceClient()
  const { data: adminRow } = await svc.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  // Not an admin: the sign-in says which account this is and offers another.
  if (!adminRow) redirect(adminEntryHref('/admin/gift-cards'))

  return (
    <Shell>
      <GiftCardDesk />
    </Shell>
  )
}
