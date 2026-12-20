import { Check } from 'lucide-react'
import { PARTY_COPY } from '@/lib/travel-party'

/**
 * The two steps of sharing a trip, above the travel party card's form:
 * confirm the booking (the booking number and email, TravelPartyGate), then
 * add the people. A real ordered list with aria-current on the step being
 * done, so a screen reader hears "2 items" and where the guest is; the
 * numbers drawn in the marks are decoration, and a finished step says
 * "Done:" in words. `pop` plays the check in once, after a match just now.
 */
export default function TravelPartySteps({ at, pop = false }: { at: 1 | 2; pop?: boolean }) {
  const firstDone = at === 2
  return (
    <ol className="tp-steps" aria-label={PARTY_COPY.stepsLabel}>
      <li className={firstDone ? 'tp-step is-done' : 'tp-step is-current'} aria-current={firstDone ? undefined : 'step'}>
        <span className={`tp-step-mark${firstDone && pop ? ' tp-step-mark--pop' : ''}`} aria-hidden="true">
          {firstDone ? <Check size={13} strokeWidth={3.25} /> : '1'}
        </span>
        <span className="tp-step-text">
          {firstDone && <span className="visually-hidden">Done: </span>}
          {PARTY_COPY.stepConfirm}
        </span>
      </li>
      <li className={firstDone ? 'tp-step is-current' : 'tp-step'} aria-current={firstDone ? 'step' : undefined}>
        <span className="tp-step-mark" aria-hidden="true">2</span>
        <span className="tp-step-text">{PARTY_COPY.stepAdd}</span>
      </li>
    </ol>
  )
}
