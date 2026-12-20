import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

/**
 * How many are travelling, as the guest said in the header's "Who" (Dec 17 2026).
 *
 * Until then that control kept the number to itself: a guest chose "3 guests" and the first tour they added was for
 * one, and the rides page opened on one. A party that missed it at checkout would have booked a single place. The
 * number is now where each of them starts:
 *  - the first tour added to a trip (lib/cart addItem); a trip that already has tours keeps its own party;
 *  - the rides page's passengers.
 * Both stay the guest's to change, and checkout prices what checkout shows, as before.
 *
 * Kept for this visit only (sessionStorage), so a number chosen months ago never prices a new trip.
 */

/** The most one online booking takes (lib/cart updateTravelers holds the same number). */
export const PARTY_MAX = 12

interface PartyStore {
  /** Null until the guest says. */
  size: number | null
  setSize: (n: number) => void
}

export const usePartyStore = create<PartyStore>()(
  persist(
    (set) => ({
      size: null,
      // Zero, or anything that is not a number of people, is "not said".
      setSize: (n) => set({ size: Number.isFinite(n) && n >= 1 ? Math.min(PARTY_MAX, Math.floor(n)) : null }),
    }),
    {
      name: 'mapl-party',
      storage: createJSONStorage(() => sessionStorage),
      // Read after mount (components/LayoutShell), as the other stores are: the server and the first paint agree.
      skipHydration: true,
      // Stored by this browser, but anything can be in there: read back through the same rule.
      merge: (stored, current) => {
        const n = (stored as { size?: unknown } | undefined)?.size
        return { ...current, size: typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.min(PARTY_MAX, Math.floor(n)) : null }
      },
    },
  ),
)
