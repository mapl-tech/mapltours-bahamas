import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getDestination, getTransferPrice, driverCost, DESTINATIONS, ZONES } from '@/lib/airport-transfers'
import { AIRPORTS } from '@/lib/airports'
import { couponDiscountCents } from '@/lib/coupons'
import { acceptedTerms, deniedMessage } from '@/lib/referrals/access'
import { composeReferrerView } from '@/lib/referrals/ledger'
import { getReferrerSession, readLedger } from '@/lib/referrals/server'
import { commissionFor, percentText, REFERRAL_DISCOUNT_PERCENT, usd } from '@/lib/referrals/rules'
import { referralTerms } from '@/lib/referrals/terms'
import type { ReferralExample } from '@/lib/referrals/share'
import ReferralShell from '@/components/referrals/ReferralShell'
import ReferralApp from '@/components/referrals/ReferralApp'

/**
 * /referrals: a referrer's page (lib/referrals). Server component: the
 * session decides who this is before anything is read (lib/referrals/access),
 * and anyone who is not a referrer goes to /referrals/login with the reason.
 * No guest's name, contact, hotel or flight reaches this page
 * (lib/referrals/ledger).
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * The ride the example prices: a resort travelers know, named by its id and
 * never its fare. Should the card drop it, the first named hotel stands in, so
 * it is always a ride the card sells.
 */
const EXAMPLE_RIDE = getDestination('atlantis-the-coral') ?? DESTINATIONS.find((d) => d.hotelId !== null && ZONES[d.zone]?.home) ?? null

/** A real example from today's prices: a round trip for two between an airport and a hotel it serves, with this referrer's rate. */
function exampleFor(percent: number): ReferralExample {
  const price = EXAMPLE_RIDE ? getTransferPrice(EXAMPLE_RIDE.id, 'round_trip', 2) : null
  const cost = EXAMPLE_RIDE ? driverCost(EXAMPLE_RIDE.id, 'round_trip', 2) : null
  if (!EXAMPLE_RIDE || price == null || cost == null) return { sentence: `Your guests save ${REFERRAL_DISCOUNT_PERCENT}% and you earn ${percentText(percent)} of what they pay.`, figures: null }
  const from = AIRPORTS[EXAMPLE_RIDE.airport].short
  const base = Math.round(price * 100)
  const paid = base - couponDiscountCents('percent', REFERRAL_DISCOUNT_PERCENT, base)
  const c = commissionFor({ totalPaid: paid / 100, subtotal: cost, percent })
  return {
    sentence: `For example, an airport ride from ${from} to ${EXAMPLE_RIDE.name} and back for two is ${usd(base)}. With your code your guests pay ${usd(paid)}, and you earn ${usd(c.cents)} once their trip has happened.`,
    figures: { what: `An airport ride from ${from} to ${EXAMPLE_RIDE.name} and back, for two`, priceCents: base, paidCents: paid, earnCents: c.cents },
  }
}

export default async function ReferralsPage() {
  const s = await getReferrerSession()
  if (!s.ok) {
    if (s.denied === 'not_signed_in') redirect('/referrals/login')
    redirect(`/referrals/login?error=${s.denied}`)
  }

  let view
  try {
    const rows = await readLedger(s.svc, { referrerId: s.referrer.id })
    view = composeReferrerView(rows, rows.referrers[0] ?? s.referrer, Date.now())
  } catch (err) {
    console.error('[referrals] page read failed', err instanceof Error ? err.message : 'error')
    return (
      <ReferralShell email={s.user.email}>
        <h1 className="ref-h1">Your referrals</h1>
        <p className="ref-lead" role="alert">{deniedMessage('unavailable')}</p>
      </ReferralShell>
    )
  }

  // Which way they signed in, so "sign in again" uses the same door.
  const { data } = await createClient().auth.getUser()
  const provider = data.user?.app_metadata?.provider === 'google' ? 'google' : 'email'

  return (
    <ReferralShell email={s.user.email}>
      <ReferralApp
        initialView={view}
        needsTerms={!acceptedTerms(s.referrer)}
        terms={referralTerms(view.me.percent)}
        example={exampleFor(view.me.percent)}
        lastSignInAt={s.user.lastSignInAt}
        provider={provider}
      />
    </ReferralShell>
  )
}
