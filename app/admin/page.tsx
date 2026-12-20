import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { adminNext } from '@/lib/admin-entry'
import AdminSignIn, { type AdminSignInState } from '@/components/admin/AdminSignIn'

/**
 * /admin: the admin section's sign-in. A signed-in admin goes straight
 * on to `next` (an admin page, lib/admin-entry) or the bookings; anyone else
 * sees the sign-in, and a signed-in account that is not an admin is told so,
 * by address, with a way to use another one. The same check as every admin
 * page (session user, then the admins allowlist through the service client);
 * a check that cannot be made says so rather than "not an admin".
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export default async function AdminEntryPage({ searchParams }: { searchParams: { next?: string | string[] } }) {
  const next = adminNext(searchParams.next)
  let state: AdminSignInState = 'signed_out'
  let email: string | null = null
  let signedIn = false
  let isAdmin = false
  try {
    const { data: { user } } = await createClient().auth.getUser()
    if (user) {
      signedIn = true
      email = user.email ?? null
      const { data, error } = await createServiceClient().from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
      if (error) state = 'unavailable'
      else if (data) isAdmin = true
      else state = 'not_admin'
    }
  } catch {
    state = 'unavailable'
  }
  // Outside the try: redirect() works by throwing, and the catch would swallow it.
  if (isAdmin) redirect(next)
  return (
    <div className="adm-page">
      <div className="adm adm-wrap adm-signin">
        <AdminSignIn next={next} state={state} email={email} signedIn={signedIn} />
      </div>
    </div>
  )
}
