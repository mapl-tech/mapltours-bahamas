import { NextResponse } from 'next/server'
import { createClient as createServerSupabase } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { normalizeGiftCode } from '@/lib/gift-cards'
import { sendGiftCardEmails } from '@/lib/email/gift-card'
import { readTwice } from '@/lib/read-twice'

/**
 * Gift-card support desk.
 *
 * Every other safeguard in this feature assumes someone can intervene when it
 * goes wrong: a mistyped recipient address, an email that bounced, a card sold
 * by mistake. Without this route those are permanent losses, because a gift
 * code lives in a service-role-only table that nothing else can read.
 *
 * Admin-gated the same way as the refund queue: session -> user -> admins
 * allowlist, checked BEFORE the service-role client is touched.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SEARCH_FAILED = 'The search did not go through just now. Please try again.'
/**
 * The name a Re-send goes by (lib/email/gift-card `again`), the same for two minutes: pressed again because no answer
 * came, it is the same copy to the mail service, not another one to the friend.
 */
const thisPress = () => new Date(Math.floor(Date.now() / 120_000) * 120_000).toISOString()

async function requireAdmin() {
  const session = createServerSupabase()
  const { data: { user } } = await session.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) }

  const svc = createServiceClient()
  const { data: adminRow } = await svc.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!adminRow) return { error: NextResponse.json({ error: 'forbidden' }, { status: 403 }) }

  return { svc, user }
}

/**
 * Look a card up by code, recipient email, or buyer email.
 *
 * With no query and `attention=1`: the paid cards whose email never went out
 * (live, not expired, no delivery, paid over five minutes ago so a delivery
 * still under way is not counted), newest first. Support should hear about
 * those before the guest writes in.
 */
export async function GET(req: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  const svc = gate.svc!

  const COLS = 'id, code, initial_amount, balance, currency, status, purchaser_name, purchaser_email, recipient_name, recipient_email, message, created_at, paid_at, delivered_at, expires_at, stripe_payment_id'
  const url = new URL(req.url)
  const q = (url.searchParams.get('q') ?? '').trim()
  if (!q) {
    if (url.searchParams.get('attention') !== '1') return NextResponse.json({ cards: [] })
    const now = Date.now()
    const { data, error } = await svc
      .from('gift_cards')
      .select(COLS)
      .eq('status', 'active')
      .is('delivered_at', null)
      .lt('paid_at', new Date(now - 5 * 60_000).toISOString())
      .or(`expires_at.is.null,expires_at.gt.${new Date(now).toISOString()}`)
      .order('paid_at', { ascending: false })
      .limit(20)
    if (error) return NextResponse.json({ error: 'Could not check deliveries.' }, { status: 500 })
    return NextResponse.json({ cards: data ?? [] })
  }

  // Try an exact code first — that is what support will usually be handed.
  const code = normalizeGiftCode(q)
  if (code) {
    const { data, error } = await readTwice(() => svc.from('gift_cards').select(COLS).eq('code', code).maybeSingle())
    if (error) return NextResponse.json({ error: SEARCH_FAILED }, { status: 500 })
    if (data) return NextResponse.json({ cards: [data] })
  }

  // Otherwise match either side's email. `ilike` so "JANE@" finds "jane@".
  //
  // % and _ are LIKE wildcards, and a comma or bracket is STRUCTURAL inside a
  // PostgREST or(...) expression: a search for "a,status.eq.used" would graft
  // an extra condition onto the filter rather than being matched as text. All
  // five are stripped, not escaped, because none of them belongs in an email
  // search anyway. Only an authenticated admin reaches this route, so the
  // ceiling was always "see more gift cards than you asked for", never
  // privilege escalation, but it is the same defect class as the profile
  // bookings leak and it is one line to close.
  const pattern = `%${q.replace(/[%_,()\\]/g, '')}%`
  const { data, error } = await readTwice(() => svc
    .from('gift_cards')
    .select(COLS)
    .or(`recipient_email.ilike.${pattern},purchaser_email.ilike.${pattern}`)
    .order('created_at', { ascending: false })
    .limit(50))
  // "Nothing matched" is an answer, and this is not one.
  if (error) return NextResponse.json({ error: SEARCH_FAILED }, { status: 500 })

  return NextResponse.json({ cards: data ?? [] })
}

/**
 * Support actions.
 *
 *   resend          deliver the card again
 *   correct_email   fix a mistyped recipient address, then deliver it there
 *   void            kill a card, e.g. after a chargeback on the purchase
 *   reactivate      undo a void, only for a card that was paid for
 *
 * A write the database did not take is said to have failed. Unread, a void that
 * never happened came back as "was already void", with the card still good for
 * its balance, and a new address that was never saved as "sent there", when the
 * code had gone to the old one again (Dec 21 2026).
 */
export async function POST(req: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  const svc = gate.svc!

  let body: { id?: string; action?: string; email?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const { id, action } = body
  if (!id || !action) return NextResponse.json({ error: 'Missing id or action.' }, { status: 400 })

  const { data: card, error: cardErr } = await readTwice(() => svc
    .from('gift_cards')
    .select('id, status, balance, recipient_email, paid_at')
    .eq('id', id)
    .maybeSingle())
  if (cardErr) return NextResponse.json({ error: 'That card could not be read just now, so nothing was changed. Please try again.' }, { status: 500 })
  if (!card) return NextResponse.json({ error: 'No such gift card.' }, { status: 404 })

  switch (action) {
    case 'correct_email': {
      const email = (body.email ?? '').trim().toLowerCase()
      if (!EMAIL_RE.test(email)) {
        return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 })
      }
      // Undelivered again until it reaches the new address, so one that cannot
      // be sent now is on the list of those, and the job tries it.
      const { data: moved, error } = await svc.from('gift_cards').update({ recipient_email: email, delivered_at: null }).eq('id', id).select('id').maybeSingle()
      if (error || !moved) {
        console.error('[gift-cards] new address not saved', id, error?.message)
        return NextResponse.json({ error: 'The new address was not saved, so nothing was sent. Please try again.' }, { status: 500 })
      }
      const emails = await sendGiftCardEmails(id, { again: thisPress() })
      return NextResponse.json({ ok: true, recipientEmail: email, emails })
    }

    case 'resend': {
      if (card.status !== 'active') {
        return NextResponse.json(
          { error: 'Only an active card can be delivered. This one is ' + card.status + '.' },
          { status: 409 },
        )
      }
      const emails = await sendGiftCardEmails(id, { again: thisPress() })
      return NextResponse.json({ ok: true, emails })
    }

    case 'void': {
      // Deliberately allowed from any state: the usual reason is a chargeback
      // on the purchase, and the card must stop being spendable immediately.
      const { data: voided, error } = await svc
        .from('gift_cards')
        .update({ status: 'void' })
        .eq('id', id)
        .neq('status', 'void')
        .select('id')
        .maybeSingle()
      if (error) {
        console.error('[gift-cards] CRITICAL: a card was not voided', id, error.message)
        return NextResponse.json({ error: 'The card may still be good: it could not be voided just now. Please press Void again.' }, { status: 500 })
      }
      return NextResponse.json({ ok: true, changed: !!voided })
    }

    case 'reactivate': {
      // A card is created at checkout holding its full balance and only turns
      // active when its payment succeeds. One voided before it was ever paid
      // must stay dead: reviving it would make that balance spendable for
      // nothing. The conditions repeat in the update so a race cannot slip by.
      if (!card.paid_at) {
        return NextResponse.json({ error: 'This card was never paid for, so it cannot be reactivated.' }, { status: 409 })
      }
      const { data: revived, error } = await svc
        .from('gift_cards')
        .update({ status: Number(card.balance) > 0 ? 'active' : 'depleted' })
        .eq('id', id)
        .eq('status', 'void')
        .not('paid_at', 'is', null)
        .select('id')
        .maybeSingle()
      if (error) return NextResponse.json({ error: 'The card could not be reactivated just now. Please try again.' }, { status: 500 })
      return NextResponse.json({ ok: true, changed: !!revived })
    }

    default:
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  }
}
