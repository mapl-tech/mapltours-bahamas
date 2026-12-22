'use client'

import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { TextField } from '@/components/checkout/one-page/fields'
import { pickupCovered, useElsewhereAsk } from '@/lib/stay-area'
import { zoneSells, type Experience } from '@/lib/experiences'
import { usePartyStore } from '@/lib/party'
import { useAuth } from '@/lib/supabase/auth-context'
import { SUPPORT_EMAIL } from '@/lib/contact'
import { lockScroll } from '@/lib/scroll-lock'
import { trackLead } from '@/lib/analytics'
import { useI18n, useI18nStore } from '@/lib/i18n'

/**
 * "Staying elsewhere?" (lib/stay-area useElsewhereAsk), from the line under a tour's price.
 *
 * A sheet on the page, not a mail link: on a computer with no mail app a mail link does nothing at all when clicked.
 * First, before anything is asked, every place the shown price already covers: a cruise guest is in no hotel, and the
 * line under the price names only hotels. Then two fields and a count for a price by email, sent from here to the
 * team's inbox (/api/contact, kind `tour_price`): most who need it are staying on another island.
 *
 * A place typed that is in our pickup area is answered at once and not sent (lib/tour-zone-of, the rule checkout and the
 * agent tools use); a guest who wants to ask anyway can. Nothing here books, prices or charges.
 *
 * A native modal <dialog> in the area sheet's shape (components/AreaSheet): the page behind is inert and stays still,
 * Escape and a tap on the shade close it, focus goes back to the button that opened it. What was typed is kept.
 */

type Step = 'ask' | 'covered' | 'sent'
type Wrong = { place?: string; email?: string; send?: string }

/** The contact route's own test of an address, so nothing passes here and is refused there. */
const EMAIL = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i
const MOST = 30
/** The site's field edge (3.97:1 on white, as the area sheet's rows and the counter here), and the error's own. */
const edge = (wrong?: string) => ({ borderColor: wrong ? '#b00020' : '#857F75' })

/** The answer opens with what the guest typed, in every language: "a villa in Cable Beach" starts a sentence there. */
const sentenceStart = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1)

/** Whether we already pick this tour up at the place typed. The lists it reads are fetched here, not with every page. */
async function covers(exp: Experience, place: string): Promise<boolean> {
  try {
    const { zoneFromPlaceText } = await import('@/lib/tour-zone-of')
    const zone = zoneFromPlaceText(place)
    return !!zone && zoneSells(exp.pricing, zone)
  } catch {
    return false
  }
}

export default function ElsewhereSheet() {
  const exp = useElsewhereAsk((s) => s.exp)
  const close = useElsewhereAsk((s) => s.close)
  const party = usePartyStore((s) => s.size)
  const { user } = useAuth()
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  const open = exp !== null

  const [step, setStep] = useState<Step>('ask')
  const [sending, setSending] = useState(false)
  const [place, setPlace] = useState('')
  const [guests, setGuests] = useState(2)
  const [email, setEmail] = useState('')
  const [website, setWebsite] = useState('')
  const [wrong, setWrong] = useState<Wrong>({})
  /** The place the guest chose to ask about although we pick up there. */
  const askAnyway = useRef<string | null>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
      setStep('ask')
      setWrong({})
      if (party) setGuests(party)
      if (user?.email) setEmail((typed) => typed || user.email!)
      d.showModal()
      title.current?.focus()
    } else if (!open && d.open) {
      d.close()
    }
    // Read once, as it opens: a number or an address changed afterwards is the guest's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => (open ? lockScroll() : undefined), [open])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    const onCancel = (e: Event) => { e.preventDefault(); closeRef.current() }
    const onClosed = () => {
      const el = opener.current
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

  // The heading becomes the answer, and focus goes to it, so it is heard as well as seen.
  const shown = useRef<Step>('ask')
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    if (ref.current?.open && step !== 'ask') title.current?.focus()
  }, [step])

  /** A press that began and ended on the shade, never one that began in a field and slid out of the sheet. */
  const pressedShade = useRef(false)
  const onShade = (e: React.MouseEvent) => {
    const box = ref.current?.getBoundingClientRect()
    return e.target === ref.current && !!box && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
  }

  const refuse = (field: 'place' | 'email', words: string) => {
    setSending(false)
    setWrong({ [field]: words })
    document.getElementById(field === 'place' ? 'else-place' : 'else-email')?.focus()
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!exp || sending) return
    const where = place.trim().replace(/\s+/g, ' ')
    if (where.length < 2) return refuse('place', t('Tell us where you are staying.'))
    setSending(true)
    setWrong({})
    // Before the email is even looked at: a guest we already pick up needs no price from us.
    if (askAnyway.current !== where && await covers(exp, where)) {
      setSending(false)
      setStep('covered')
      return
    }
    if (!EMAIL.test(email.trim())) return refuse('email', t('Enter an email we can answer, such as you@email.com.'))
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'tour_price', tourId: exp.id, place: where, guests, email: email.trim(),
          lang: useI18nStore.getState().lang.code, website,
        }),
      })
      if (!res.ok) {
        setWrong({ send: t('We could not send that. Try again, or write to {email}.').replace('{email}', SUPPORT_EMAIL) })
        return
      }
      setStep('sent')
      trackLead('tour_elsewhere')
    } catch {
      setWrong({ send: t('The connection dropped. Please try again.') })
    } finally {
      setSending(false)
    }
  }

  const heading = step === 'sent' ? t('Request sent.') : step === 'covered' ? t('We pick up there.') : t('Staying elsewhere?')
  const again = (anyway: boolean) => {
    askAnyway.current = anyway ? place.trim().replace(/\s+/g, ' ') : null
    if (!anyway) setPlace('')
    setStep('ask')
    // After the form is back on the page.
    requestAnimationFrame(() => document.getElementById(anyway ? 'else-email' : 'else-place')?.focus())
  }

  return (
    <dialog
      ref={ref}
      className="area-sheet else-sheet"
      aria-labelledby="else-title"
      aria-describedby={step === 'ask' ? 'else-lead' : 'else-answer'}
      onMouseDown={(e) => { pressedShade.current = onShade(e) }}
      onClick={(e) => { if (pressedShade.current && onShade(e)) closeRef.current() }}
    >
      <div className="area-sheet-head">
        <h2 className="area-sheet-title" id="else-title" ref={title} tabIndex={-1}>{heading}</h2>
        <button type="button" className="area-sheet-x" aria-label={t('Close')} onClick={() => closeRef.current()}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>

      {step === 'ask' ? (
        <>
          <p className="area-sheet-sub" id="else-lead">{t('This price includes pickup and drop-off at:')}</p>
          <ul className="else-list">
            {(exp ? pickupCovered(exp) : []).map((line) => (
              <li key={line}><Check size={18} strokeWidth={2.6} aria-hidden="true" /><span>{t(line)}</span></li>
            ))}
          </ul>
          <form className="else-form" noValidate onSubmit={submit}>
            <p className="else-ask">{t('Somewhere else? Tell us where, and we will email you a price.')}</p>
            <TextField
              id="else-place" label={t('Where are you staying?')} value={place} error={wrong.place}
              onChange={(v) => { setPlace(v); if (wrong.place) setWrong({}) }}
              placeholder={t('Hotel or villa, and the town')} autoComplete="off" maxLength={120} required style={edge(wrong.place)}
            />
            <div className="else-guests">
              <span id="else-guests">{t('How many people?')}</span>
              <div role="group" aria-labelledby="else-guests" className="else-count">
                <button type="button" aria-label={t('Fewer people')} disabled={guests <= 1} onClick={() => setGuests((n) => Math.max(1, n - 1))}>−</button>
                <output aria-live="polite">{guests}</output>
                <button type="button" aria-label={t('More people')} disabled={guests >= MOST} onClick={() => setGuests((n) => Math.min(MOST, n + 1))}>+</button>
              </div>
            </div>
            <TextField
              id="else-email" label={t('Where we send the price')} value={email} error={wrong.email}
              onChange={(v) => { setEmail(v); if (wrong.email) setWrong({}) }}
              type="email" inputMode="email" autoComplete="email" placeholder="you@email.com" maxLength={200} required style={edge(wrong.email)}
            />
            {/* Hidden from people, filled by bots: the contact route's own trap (components/transfers/TransfersView). */}
            <input
              type="text" name="mapl_hp_field" tabIndex={-1} autoComplete="off" data-1p-ignore="true" data-lpignore="true" data-form-type="other"
              value={website} onChange={(e) => setWebsite(e.target.value)} aria-hidden="true" hidden style={{ display: 'none' }}
            />
            {wrong.send && <p className="else-wrong" role="alert">{wrong.send}</p>}
            <button type="submit" className="btn-primary else-send" disabled={sending}>{sending ? t('Sending…') : t('Ask for a price')}</button>
            <p className="else-note">{t('A person replies within 24 hours. Nothing is booked or charged.')}</p>
          </form>
          <p className="else-foot">{t('Or write to')} <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
        </>
      ) : (
        <div className="else-answer">
          {/* Functions, not strings: a typed "$&" is the guest's text, never a pattern. */}
          <p id="else-answer">
            {step === 'covered'
              ? t('{place} is in our pickup area, so the price shown is your price. Add the tour, then choose your pickup at checkout.').replace('{place}', () => sentenceStart(place.trim()))
              : t('We will email {email} a price for your pickup within 24 hours. Nothing has been booked or charged.').replace('{email}', () => email.trim())}
          </p>
          <button type="button" className="btn-primary else-send" onClick={() => closeRef.current()}>{t('Back to the tour')}</button>
          <button type="button" className="else-again" onClick={() => again(step === 'covered')}>
            {step === 'covered' ? t('Ask us anyway') : t('Ask about another place')}
          </button>
        </div>
      )}
    </dialog>
  )
}
