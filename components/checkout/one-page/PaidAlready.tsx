import { Check } from 'lucide-react'
import Arrow from '@/components/ui/Arrow'

/**
 * In place of the card form when this tab's earlier payment turns out to have gone through (lib/unsettled-payment,
 * lib/already-paid): the guest whose connection dropped is told before typing a card a second time. `href` is the
 * booking's confirmation, as the checkout route answered it.
 */
export default function PaidAlready({ href }: { href: string }) {
  return (
    <div role="alert" style={{ padding: 20, borderRadius: 'var(--r-md)', background: 'var(--emerald-dim)', border: '1px solid rgba(18,86,58,0.22)', fontFamily: 'var(--font-dm-sans)' }}>
      <p style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 700, lineHeight: 1.4, color: 'var(--emerald)' }}>
        <Check size={18} strokeWidth={2.5} aria-hidden style={{ flexShrink: 0 }} />
        <span>Your payment went through.</span>
      </p>
      <p style={{ marginTop: 6, fontSize: 15, lineHeight: 1.55, color: 'var(--text-primary)' }}>
        This booking is paid for, so there is nothing more to pay. You were charged once.
      </p>
      <a href={href} className="btn-primary" style={{ marginTop: 16, minHeight: 48, padding: '0 24px', fontSize: 15, fontWeight: 700, display: 'inline-flex', alignItems: 'center' }}>
        See your confirmation<Arrow />
      </a>
    </div>
  )
}
