'use client'

import { useEffect, useRef } from 'react'
import type { TermsSection } from '@/lib/referrals/terms'
import { TERMS_VERSION, dayText } from '@/lib/referrals/rules'
import { BRAND } from '@/lib/region'
import { lockScroll } from '@/lib/scroll-lock'

/**
 * The referral terms in a popup. A native modal <dialog>, as the driver
 * portal's are (components/driver/fleet/Sheet): the page behind
 * is inert, Escape is the platform's own, a tap on the shade closes it, and
 * the page stays still under it (lib/scroll-lock). A sheet from the bottom
 * of a phone, a centred card from 640px. Opening focuses the title, so a
 * screen reader starts at the top of the text; closing hands focus back to
 * the button that opened it, or to `returnTo` (the agree box, after "I
 * agree"). The words are the approved terms (lib/referrals/terms), unchanged.
 */
export default function TermsDialog({ open, onClose, terms, onAgree, returnTo }: {
  open: boolean
  onClose: () => void
  terms: TermsSection[]
  /** On the first step: "I agree" ticks the agree box and closes. */
  onAgree?: () => void
  /** Where focus goes back to on close. Safari gives a tapped button no focus, so the opener is passed in. */
  returnTo?: HTMLElement | null
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const returnRef = useRef(returnTo)
  returnRef.current = returnTo

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
      d.showModal()
      // The body scrolls inside the dialog; it always opens at the first section.
      d.querySelector('.ref-dialog-body')?.scrollTo({ top: 0 })
      title.current?.focus()
    } else if (!open && d.open) {
      d.close()
    }
  }, [open])

  // The page behind stays still while it is open (iOS scrolls the page under a modal dialog otherwise).
  useEffect(() => (open ? lockScroll() : undefined), [open])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    const onCancel = (e: Event) => { e.preventDefault(); closeRef.current() }
    const onClosed = () => {
      const el = returnRef.current ?? opener.current
      opener.current = null
      if (el && el.isConnected) el.focus({ preventScroll: true })
    }
    d.addEventListener('cancel', onCancel)
    d.addEventListener('close', onClosed)
    return () => {
      d.removeEventListener('cancel', onCancel)
      d.removeEventListener('close', onClosed)
      if (d.open) d.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className="ref-dialog"
      aria-labelledby="ref-terms-dialog-title"
      aria-describedby="ref-terms-dialog-date"
      // A tap on the shade around the card (the dialog itself, not its content) closes it.
      onClick={(e) => { if (e.target === ref.current) closeRef.current() }}
    >
      <div className="ref-dialog-head">
        <div className="ref-dialog-heading">
          <h2 className="ref-dialog-title" id="ref-terms-dialog-title" ref={title} tabIndex={-1}>The referral terms</h2>
          <p className="ref-dialog-meta" id="ref-terms-dialog-date">{BRAND} referrals · dated {dayText(TERMS_VERSION)}, {TERMS_VERSION.slice(0, 4)}</p>
        </div>
        <button type="button" className="ref-x" aria-label="Close the terms" onClick={() => closeRef.current()}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
      {/* Focusable, so a keyboard alone can scroll the text it is asked to agree to (axe: scrollable-region-focusable). */}
      <div className="ref-dialog-body" tabIndex={0} role="region" aria-label="The referral terms, full text">
        <ol className="ref-terms">
          {terms.map((t, i) => (
            <li key={t.title}>
              <span className="ref-terms-n" aria-hidden="true">{i + 1}</span>
              <div>
                <h3>{t.title}</h3>
                <p>{t.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="ref-dialog-foot">
        {onAgree && <button type="button" className="btn-primary ref-btn" onClick={onAgree}>I agree</button>}
        <button type="button" className={onAgree ? 'ref-pill ref-btn' : 'btn-primary ref-btn'} onClick={() => closeRef.current()}>Close</button>
      </div>
    </dialog>
  )
}
