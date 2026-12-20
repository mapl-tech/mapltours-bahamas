'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { LockKeyhole, Mail } from 'lucide-react'
import Arrow from '@/components/ui/Arrow'
import TravelPartySteps from '@/components/checkout/TravelPartySteps'
import { PARTY_COPY, partyEmail, refCode, tidyRefInput, type PartyUnlockedView } from '@/lib/travel-party'
import { CONTACT_EMAIL } from '@/lib/region'

/**
 * The booking number and email, typed before anyone sees or changes a travel
 * party (owner, Nov 29 2026: "For safety and security, we can't have this. We
 * need the person to also enter the booking number and then enter the email
 * so it can be more secure."). Lives inside TravelPartyCard, on the
 * confirmation pages and on /travel-party alike, and asks
 * app/api/travel-party/verify, which decides.
 *
 * Two fields in that order and one button. The booking number forgives case,
 * spaces and a missing MAPL- (lib/travel-party refCode); the email is the one
 * the device already knows (autocomplete="email"). A shape problem is marked
 * on its own field; a mismatch is one sentence under the button that never
 * says which of the two was wrong.
 *
 * A refusal is heard once and seen where the eye is:
 *   - A problem with one field (nothing typed, not the shape of a booking
 *     number or an email) is written under that field. If focus is already
 *     there (Enter), it is an alert. Otherwise focus moves to the field, whose
 *     description carries it: the card's own rule.
 *   - A refusal of the pair (no match, too many tries, a failure) is about
 *     neither field alone. It is written under the button that was pressed,
 *     as an alert, and focus stays where it is. Moving focus to a field there
 *     would open a phone's keyboard over the words.
 * The button stays focusable while the request runs (aria-disabled), and says
 * what is happening.
 */

type Field = 'ref' | 'email'

/** How long the check takes to fade before the party arrives: the site's --dur-fast (0.18s). */
const LEAVE_MS = 180
interface Problem {
  text: string
  /** Changes with each refusal, so an alert with the same words is announced again. */
  n: number
  alert: boolean
  /** The field it is about, or null for the pair (a mismatch, a wait, a failure). */
  field: Field | null
}

interface Answer {
  ok?: boolean
  message?: string
  field?: Field
  view?: PartyUnlockedView
}

export default function TravelPartyGate({
  bookingId,
  notice,
  focusOnMount = false,
  onUnlocked,
}: {
  bookingId: string
  /** Said first when the check is asked for again (the half hour ran out). */
  notice?: string | null
  /** Put focus in the booking number when the gate replaces a form the person was using. */
  focusOnMount?: boolean
  onUnlocked: (view: PartyUnlockedView, message: string) => void
}) {
  const uid = useId()
  const refInput = useRef<HTMLInputElement>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const sendRef = useRef<HTMLButtonElement>(null)
  const [ref, setRef] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  // Matched: the check fades out (still "Checking…") before the party arrives, so the swap reads as one movement.
  const [leaving, setLeaving] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  // A request to move focus, run after the render that shows the message.
  const [focusTo, setFocusTo] = useState<{ field: Field; n: number } | null>(null)

  useEffect(() => {
    if (focusOnMount) refInput.current?.focus()
  }, [focusOnMount])

  useEffect(() => {
    if (focusTo) (focusTo.field === 'ref' ? refInput : emailInput).current?.focus()
  }, [focusTo])

  const fieldOf = (el: Element | null): Field | null =>
    el && el === refInput.current ? 'ref' : el && el === emailInput.current ? 'email' : null

  /** Show a refusal, heard once (see the header): the pair's under the button as an alert; a field's under the field, focus moved there unless already there. */
  function refuse(text: string, field: Field | null) {
    if (field === null) {
      setProblem((p) => ({ text, n: (p?.n ?? 0) + 1, alert: true, field: null }))
      // Safari gives a clicked button no focus, which leaves it on the page: put it on the button, as every other browser has it.
      const active = typeof document === 'undefined' ? null : document.activeElement
      if (fieldOf(active) === null && active !== sendRef.current) sendRef.current?.focus({ preventScroll: true })
      return
    }
    const at = typeof document === 'undefined' ? null : fieldOf(document.activeElement)
    const stay = at === field
    setProblem((p) => ({ text, n: (p?.n ?? 0) + 1, alert: stay, field }))
    if (!stay) setFocusTo((f) => ({ field, n: (f?.n ?? 0) + 1 }))
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const code = refCode(ref)
    if (!code) return refuse(ref.trim() ? PARTY_COPY.refInvalid : PARTY_COPY.refMissing, 'ref')
    if (!partyEmail(email)) return refuse(email.trim() ? PARTY_COPY.gateEmailInvalid : PARTY_COPY.gateEmailMissing, 'email')

    setBusy(true)
    setProblem(null)
    let status = 0
    let body: Answer = {}
    try {
      const res = await fetch('/api/travel-party/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ bookingId, ref, email }),
      })
      status = res.status
      body = (await res.json().catch(() => ({}))) as Answer
    } catch {
      status = 0
    }
    if (status === 200 && body.ok && body.view) {
      // Fade the check out first (the button still says "Checking…"), unless motion is reduced.
      const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      if (!still) {
        setLeaving(true)
        await new Promise((r) => setTimeout(r, LEAVE_MS))
      }
      onUnlocked(body.view, body.message || PARTY_COPY.confirmed)
      return
    }
    setBusy(false)
    const field = status === 400 && (body.field === 'ref' || body.field === 'email') ? body.field : null
    refuse(body.message || PARTY_COPY.failed, field)
  }

  // On a phone keyboard the booking number's key reads "Next": go to the email while it is empty.
  function onRefKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !email.trim()) {
      e.preventDefault()
      emailInput.current?.focus()
    }
  }

  const ids = {
    notice: `${uid}-notice`,
    intro: `${uid}-intro`,
    ref: `${uid}-ref`,
    refHint: `${uid}-ref-hint`,
    refError: `${uid}-ref-error`,
    email: `${uid}-email`,
    emailError: `${uid}-email-error`,
    error: `${uid}-error`,
  }
  const pairError = problem !== null && problem.field === null
  const describe = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(' ') || undefined

  const refInvalid = problem?.field === 'ref' || pairError

  return (
    <form className="tp-gate" data-leaving={leaving ? '' : undefined} onSubmit={onSubmit} noValidate>
      <TravelPartySteps at={1} />

      {/* Why we ask (or, asked again, the notice in its place): also the booking number's description, so it is heard on arriving there by Tab or by focus moved there. */}
      {notice ? (
        <p id={ids.notice} className="tp-gate-notice" role="status">{notice}</p>
      ) : (
        <p id={ids.intro} className="tp-gate-intro">
          <LockKeyhole className="tp-gate-lock" size={18} strokeWidth={2.25} aria-hidden="true" focusable="false" />
          <span>{PARTY_COPY.gateIntro}</span>
        </p>
      )}

      <div className="tp-field">
        <label htmlFor={ids.ref} className="tp-label">{PARTY_COPY.refLabel}</label>
        <p id={ids.refHint} className="tp-hint">{PARTY_COPY.refHint}</p>
        {/* The field prints MAPL- as the confirmation does; a press on it puts the caret in the field. */}
        <div
          className="tp-code"
          data-invalid={refInvalid ? '' : undefined}
          onPointerDown={(e) => {
            if (e.target !== refInput.current) {
              e.preventDefault()
              refInput.current?.focus()
            }
          }}
        >
          <span className="tp-code-prefix" aria-hidden="true">MAPL-</span>
          <input
            ref={refInput}
            id={ids.ref}
            className="tp-code-input"
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            value={ref}
            onChange={(e) => {
              setRef(tidyRefInput(e.target.value))
              if (problem) setProblem(null)
            }}
            onKeyDown={onRefKeyDown}
            aria-invalid={refInvalid ? true : undefined}
            aria-describedby={describe(problem?.field === 'ref' && ids.refError, pairError && ids.error, notice ? ids.notice : ids.intro, ids.refHint)}
          />
        </div>
        {problem?.field === 'ref' && (
          <p key={problem.n} id={ids.refError} className="tp-error" role={problem.alert ? 'alert' : undefined}>{problem.text}</p>
        )}
      </div>

      <div className="tp-field">
        <label htmlFor={ids.email} className="tp-label">{PARTY_COPY.gateEmailLabel}</label>
        <div className="tp-iconfield">
          <Mail className="tp-iconfield-icon" size={18} strokeWidth={2} aria-hidden="true" focusable="false" />
          <input
            ref={emailInput}
            id={ids.email}
            className="tp-input tp-input--icon"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={254}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              if (problem) setProblem(null)
            }}
            aria-invalid={problem?.field === 'email' || pairError ? true : undefined}
            aria-describedby={describe(problem?.field === 'email' && ids.emailError, pairError && ids.error)}
          />
        </div>
        {problem?.field === 'email' && (
          <p key={problem.n} id={ids.emailError} className="tp-error" role={problem.alert ? 'alert' : undefined}>{problem.text}</p>
        )}
      </div>

      <button
        ref={sendRef}
        type="submit"
        className="btn-primary tp-send tp-gate-send"
        aria-disabled={busy || undefined}
        data-busy={busy ? '' : undefined}
      >
        {busy ? (
          <>
            <span className="tp-spin" aria-hidden="true" />
            {PARTY_COPY.gateBusy}
          </>
        ) : (
          <>
            {PARTY_COPY.gateButton}
            <Arrow />
          </>
        )}
      </button>
      {pairError && (
        <p key={problem.n} id={ids.error} className="tp-error" role={problem.alert ? 'alert' : undefined}>{problem.text}</p>
      )}
      <p className="tp-gate-help">
        {PARTY_COPY.gateHelp} <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </form>
  )
}
