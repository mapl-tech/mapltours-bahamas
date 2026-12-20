'use client'

import { useEffect } from 'react'
import { isPaymentInFlight } from '@/lib/payment-lock'

/**
 * A checkout page that paid is never shown again as it was left (Dec 17 2026).
 *
 * Browsers keep a page whole in memory and put it back on Back. The Pay button stays locked once a payment has gone
 * through, so a second tap can never land on it; put back from memory, the page showed the trip that had just been paid
 * for, its price, and a button saying "Confirming…" for good. The same after a bank's own page is left by Back. Loaded
 * fresh, it reads the cart as it is now: empty once the confirmation has been seen.
 *
 * Only then. A guest who left to read a policy, or whose card was declined, comes back to everything they had typed.
 */
export function useFreshAfterPaying(): void {
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => { if (e.persisted && isPaymentInFlight()) window.location.reload() }
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])
}
