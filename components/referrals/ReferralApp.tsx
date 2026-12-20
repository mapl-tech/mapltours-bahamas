'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReferrerView, CodeView, EarningView, PayoutView } from '@/lib/referrals/ledger'
import type { TermsSection } from '@/lib/referrals/terms'
import type { PayoutAccountInput } from '@/lib/referrals/payout-account'
import { codeProblem, codeProblemMessage, dayText, normalizeReferralCode, shortDay, usd, percentText, LABEL_MAX_LENGTH, REAUTH_MAX_AGE_MINUTES } from '@/lib/referrals/rules'
import { earningGroup, setupState, shareMessage, SETUP_STEPS, type ReferralExample } from '@/lib/referrals/share'
import { goToEmailSignIn } from '@/lib/email-sign-in'
import { BRAND, CONTACT_EMAIL, GOOGLE_SIGN_IN_CLIENT_ID } from '@/lib/region'
import GoogleSignInButton from '@/components/GoogleSignInButton'
import PayoutAccountForm, { emptyPayoutValues, type PayoutValues, type SaveOutcome } from './PayoutAccountForm'
import TermsDialog from './TermsDialog'

/**
 * The referral page (/referrals), full page like the driver portal.
 * First the terms: one short step, with what one booking earns
 * shown before anything is asked, and the terms themselves in a popup
 * (TermsDialog). Then the page a referrer comes back to: until set-up is
 * done, its next step at the top (the first code, then the Wise account);
 * after that, one dark card with the next payout (or, before the first
 * booking, the code to share) and its one filled action, Share; the money
 * still coming and already paid; then Codes, Bookings and Payouts as tabs
 * that carry their counts; then where we pay you and how it all works.
 * Every figure comes from the server's view (lib/referrals/ledger), the same
 * one the admin page and the payout run use.
 *
 * Every action answers in place, under the control that asked, and keeps the
 * keyboard where it was or moves it to what the action made.
 */

interface Props {
  initialView: ReferrerView
  needsTerms: boolean
  terms: TermsSection[]
  /** One real fare with the code and the commission on it (app/referrals/page.tsx). */
  example: ReferralExample
  lastSignInAt: string | null
  provider: 'google' | 'email'
}

type Api = { ok: boolean; status: number; json: Record<string, unknown> }
type Take = (r: Api) => boolean
type Tab = 'codes' | 'bookings' | 'payouts'
const TABS: Tab[] = ['codes', 'bookings', 'payouts']

async function call(path: string, body: Record<string, unknown>): Promise<Api> {
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: res.ok, status: res.status, json }
  } catch {
    return { ok: false, status: 0, json: { error: 'No connection. Check your internet and try again.' } }
  }
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there'
const focusSoon = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus())

/** Copy text; false when the browser will not (an old browser, a refused permission). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * The phone's own share sheet where there is one (WhatsApp, Instagram, Messages), else the words are copied.
 * Called straight from the tap, so the browser lets the sheet open.
 */
async function shareText(text: string): Promise<'shared' | 'cancelled' | 'copied' | 'failed'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ text })
      return 'shared'
    } catch (e) {
      if ((e as { name?: string } | null)?.name === 'AbortError') return 'cancelled'
    }
  }
  return (await copyText(text)) ? 'copied' : 'failed'
}

/** The code the page offers first: the live one with the most bookings, the first made when they tie. */
function leadCode(codes: CodeView[]): CodeView | null {
  let best: CodeView | null = null
  for (const c of codes) if (c.state === 'active' && (!best || c.bookings > best.bookings)) best = c
  return best
}

/* Icons: drawn, 18px, hidden from screen readers (the button's words name it). */
const svg = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, focusable: false }
const IconCopy = () => <svg {...svg}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
const IconCheck = () => <svg {...svg}><path d="M20 6 9 17l-5-5" /></svg>
const IconShare = () => <svg {...svg}><path d="M12 3v12" /><path d="m7 8 5-5 5 5" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" /></svg>
const IconPlus = () => <svg {...svg}><path d="M12 5v14M5 12h14" /></svg>
const IconBank = () => <svg {...svg}><path d="M3 10h18" /><path d="m12 3 9 5H3l9-5Z" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8" /><path d="M3 21h18" /></svg>
/* The dark card's faint mark, drawn large off its corner: a banknote for the payout, a ticket for the code. */
const art = { className: 'ref-hero-art', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, focusable: false }
const ArtNote = () => <svg {...art}><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" /></svg>
const ArtTicket = () => <svg {...art}><path d="M3 9a3 3 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a3 3 0 0 0 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1Z" /><path d="M13 5v2M13 11v2M13 17v2" /></svg>
const IconDoc = () => <svg {...svg}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h4" /></svg>

/** A label that changes for a moment ("Copy code", then "Copied") without the button changing width. */
function Swap({ on, off, onText }: { on: boolean; off: string; onText: string }) {
  return (
    <span className="ref-swap">
      <span className={on ? 'is-hidden' : undefined}>{off}</span>
      <span className={on ? undefined : 'is-hidden'}>{onText}</span>
    </span>
  )
}

export default function ReferralApp(props: Props) {
  const [view, setView] = useState(props.initialView)
  const [needsTerms, setNeedsTerms] = useState(props.needsTerms)
  const codeInput = useRef<HTMLInputElement>(null)
  // Once the terms are agreed, the page opens at the top with the first code's field focused. After the page
  // has rendered (an effect, not the next frame: Safari can paint a frame before React has put the field there).
  const [toCode, setToCode] = useState(false)
  const [startTab, setStartTab] = useState<Tab | null>(null)
  useEffect(() => {
    if (needsTerms || !toCode) return
    window.scrollTo({ top: 0 })
    // A partner who already has a code (agreeing to new terms) has no first-code field: their codes take the keyboard.
    ;(codeInput.current ?? document.getElementById('ref-panel-codes'))?.focus()
    setToCode(false)
  }, [needsTerms, toCode])

  // An answer from the server: the fresh view, or, if it could not be read, the page again.
  const take = useCallback((r: Api): boolean => {
    if (r.status === 401) { window.location.assign('/referrals/login'); return false }
    if (r.ok && r.json.view) { setView(r.json.view as ReferrerView); return true }
    if (r.ok) { window.location.reload(); return true }
    return false
  }, [])

  if (needsTerms) {
    return (
      <Welcome view={view} terms={props.terms} example={props.example} onAccepted={(r) => {
        if (take(r)) {
          setNeedsTerms(false)
          setStartTab('codes')
          setToCode(true)
        }
      }} />
    )
  }
  return <Dashboard view={view} take={take} terms={props.terms} example={props.example} lastSignInAt={props.lastSignInAt} provider={props.provider} codeInput={codeInput} startTab={startTab} />
}

/* ── Set-up progress ─────────────────────────────────────────────────── */

/**
 * Four segments and the step that is next, in words. On a phone only the next step is named (the four
 * names do not fit a row); from 640px each segment carries its name. A screen reader hears the list.
 */
function Progress({ done, headingId }: { done: readonly boolean[]; headingId?: string }) {
  const next = done.findIndex((d) => !d)
  const count = done.filter(Boolean).length
  const caption = next === -1
    ? <>All {SETUP_STEPS.length} steps done</>
    : <>Step {next + 1} of {SETUP_STEPS.length}: <strong>{SETUP_STEPS[next]}</strong></>
  return (
    <div className="ref-progress">
      {headingId ? <h2 className="ref-progress-label" id={headingId} tabIndex={-1}>{caption}</h2> : <p className="ref-progress-label">{caption}</p>}
      <ol className="ref-progress-steps" aria-label={`Set-up: ${count} of ${SETUP_STEPS.length} steps done`}>
        {SETUP_STEPS.map((s, i) => (
          <li key={s} className={done[i] ? 'is-done' : i === next ? 'is-now' : undefined} aria-current={i === next ? 'step' : undefined}>
            <span className="ref-progress-name">{s}<span className="sr-only">{done[i] ? ', done' : i === next ? ', next' : ''}</span></span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** The worked example as a receipt: the fare, what guests pay with the code (and save), and the commission. */
function Example({ example }: { example: ReferralExample }) {
  const f = example.figures
  if (!f) return <p className="ref-card-lead">{example.sentence}</p>
  return (
    <figure className="ref-example">
      <figcaption className="ref-example-what">{f.what}</figcaption>
      <dl className="ref-receipt">
        <div>
          <dt>The price</dt>
          <dd>{usd(f.priceCents)}</dd>
        </div>
        <div>
          <dt>With your code, your guests pay</dt>
          <dd>{usd(f.paidCents)}<span className="ref-receipt-sub">They save {usd(f.priceCents - f.paidCents)}</span></dd>
        </div>
        <div className="ref-receipt-you">
          <dt>You earn</dt>
          <dd>{usd(f.earnCents)}</dd>
        </div>
      </dl>
    </figure>
  )
}

/** The three steps, as numbered cards: share, they book and travel, we pay you on the 1st. */
function Steps({ view }: { view: ReferrerView }) {
  return (
    <ol className="ref-how">
      <li>
        <span className="ref-how-n" aria-hidden="true">1</span>
        <p className="ref-how-t">Share your code</p>
        <p className="ref-how-d">With your guests, in your welcome book, on WhatsApp, or in a post. In a post, say that you earn from it, for example with #ad.</p>
      </li>
      <li>
        <span className="ref-how-n" aria-hidden="true">2</span>
        <p className="ref-how-t">They book and travel</p>
        <p className="ref-how-d">They type your code at checkout and save {view.me.discount}% on airport rides and tours.</p>
      </li>
      <li>
        <span className="ref-how-n" aria-hidden="true">3</span>
        <p className="ref-how-t">We pay you on the 1st</p>
        <p className="ref-how-d">You earn {percentText(view.me.percent)} of what they pay. We pay on the 1st of each month for trips that have happened, free, into your Wise account.</p>
      </li>
    </ol>
  )
}

/** The button that opens the terms popup: a document icon and what it opens, never "More". */
function TermsButton({ id, onOpen, children }: { id: string; onOpen: (el: HTMLElement) => void; children: React.ReactNode }) {
  return (
    <button type="button" id={id} className="ref-terms-btn" aria-haspopup="dialog" onClick={(e) => onOpen(e.currentTarget)}>
      <IconDoc />{children}
    </button>
  )
}

/* ── The first step: who you are, and the terms ──────────────────────── */

function Welcome({ view, terms, example, onAccepted }: { view: ReferrerView; terms: TermsSection[]; example: ReferralExample; onAccepted: (r: Api) => void }) {
  const [name, setName] = useState(view.me.name)
  const [business, setBusiness] = useState(view.me.business ?? '')
  const [agree, setAgree] = useState(false)
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const agreeRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  // The terms popup, and where the keyboard goes when it closes: its button, or the agree box after "I agree".
  const [termsOpen, setTermsOpen] = useState(false)
  const [returnTo, setReturnTo] = useState<HTMLElement | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!name.trim()) { setError({ field: 'name', message: 'Type your name.' }); nameRef.current?.focus(); return }
    if (!agree) { setError({ field: 'accept', message: 'Tick the box to agree to the referral terms.' }); agreeRef.current?.focus(); return }
    setBusy(true)
    setError(null)
    const r = await call('/api/referrals', { action: 'accept_terms', name, business, accept: true })
    setBusy(false)
    if (r.ok) { onAccepted(r); return }
    setError({ field: (r.json.field as string) ?? null, message: (r.json.error as string) ?? 'That did not save. Try again in a moment.' })
  }

  return (
    <div className="ref-welcome">
      <div className="ref-welcome-intro">
        {view.me.business && <p className="ref-eyebrow">{view.me.business}</p>}
        <h1 className="ref-h1">Welcome, {firstName(view.me.name)}.</h1>
        <p className="ref-lead">
          Send your guests to {BRAND}. They save {view.me.discount}% on airport rides and tours with your code, and you earn {percentText(view.me.percent)} of what they pay.
        </p>
        <Progress done={[true, false, false, false]} />
      </div>

      <div className="ref-welcome-value">
        {example.figures && (
          <section className="ref-card" aria-labelledby="ref-example-title">
            <div className="ref-card-head"><h2 className="ref-card-title" id="ref-example-title">What one booking earns you</h2></div>
            <div className="ref-card-body">
              <Example example={example} />
              <p className="ref-hint ref-after">We pay on the 1st of each month for trips that have happened, free, into your Wise account.</p>
            </div>
          </section>
        )}
        <section className="ref-card" aria-labelledby="ref-steps-title">
          <div className="ref-card-head"><h2 className="ref-card-title" id="ref-steps-title">How it works</h2></div>
          <div className="ref-card-body"><Steps view={view} /></div>
        </section>
      </div>

      <section className="ref-card ref-welcome-form" aria-labelledby="ref-terms-title">
        <div className="ref-card-head"><h2 className="ref-card-title" id="ref-terms-title">Your details and the terms</h2></div>
        <form className="ref-card-body" onSubmit={submit} noValidate>
          {!example.figures && <p className="ref-card-lead">{example.sentence}</p>}
          <div className="ref-field">
            <label className="ref-label" htmlFor="ref-name">Your name</label>
            <input ref={nameRef} id="ref-name" className="ref-input" type="text" autoComplete="name" value={name} maxLength={120}
              onChange={(e) => setName(e.target.value)} aria-invalid={error?.field === 'name' || undefined} aria-describedby={error?.field === 'name' ? 'ref-welcome-err' : undefined} />
          </div>
          <div className="ref-field">
            <label className="ref-label" htmlFor="ref-business">Business <span className="ref-opt">(optional)</span></label>
            <input id="ref-business" className="ref-input" type="text" autoComplete="organization" value={business} maxLength={120} onChange={(e) => setBusiness(e.target.value)} />
          </div>
          <div className="ref-terms-box">
            <p className="ref-terms-box-text">{terms.length} short sections. Read them before you agree.</p>
            <TermsButton id="ref-terms-open" onOpen={(el) => { setReturnTo(el); setTermsOpen(true) }}>Read the referral terms</TermsButton>
          </div>
          <label className="ref-check" htmlFor="ref-agree">
            <input ref={agreeRef} id="ref-agree" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)}
              aria-invalid={error?.field === 'accept' || undefined} aria-describedby={error?.field === 'accept' ? 'ref-welcome-err' : undefined} />
            <span>I agree to the referral terms.</span>
          </label>
          <p id="ref-welcome-err" className={error ? 'ref-status ref-status--error' : 'ref-status'} role="alert">{error?.message ?? ''}</p>
          <div className="ref-actions ref-actions--stack ref-after">
            <button type="submit" className="btn-primary ref-btn" aria-disabled={busy || undefined} data-busy={busy ? '' : undefined}>
              {busy ? 'Saving' : 'Agree and continue'}
            </button>
          </div>
          <p className="ref-hint ref-after">Questions? Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
        </form>
      </section>

      <TermsDialog
        open={termsOpen}
        terms={terms}
        returnTo={returnTo}
        onClose={() => setTermsOpen(false)}
        onAgree={() => {
          setAgree(true)
          if (error?.field === 'accept') setError(null)
          setReturnTo(agreeRef.current)
          setTermsOpen(false)
        }}
      />
    </div>
  )
}

/* ── The page a referrer comes back to ───────────────────────────────── */

function Dashboard({ view, take, terms, example, lastSignInAt, provider, codeInput, startTab }: {
  view: ReferrerView
  take: Take
  terms: TermsSection[]
  example: ReferralExample
  lastSignInAt: string | null
  provider: 'google' | 'email'
  codeInput: React.RefObject<HTMLInputElement>
  /** Codes, straight after the terms are agreed (their panel takes the keyboard). */
  startTab: Tab | null
}) {
  const live = view.codes.filter((c) => c.state !== 'retired')
  const setup = setupState({ liveCodes: live.length, hasAccount: !!view.account })
  const active = view.earnings.length > 0 || view.payouts.length > 0
  const share = leadCode(view.codes)

  // The tabs: Bookings first for a partner with bookings (where the news is), else Codes. A link or a reload
  // that names a tab (#codes, #bookings, #payouts) opens on it, and choosing one keeps it in the address.
  const [tab, setTabState] = useState<Tab>(startTab ?? (view.earnings.length > 0 ? 'bookings' : 'codes'))
  useEffect(() => {
    const h = window.location.hash.slice(1)
    if (!startTab && (TABS as string[]).includes(h)) setTabState(h as Tab)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const setTab = useCallback((t: Tab) => {
    setTabState(t)
    try { window.history.replaceState(null, '', `#${t}`) } catch { /* the tab still changes */ }
  }, [])

  // A code just made (it may have been made in the set-up card, which then moves on): its card takes the keyboard.
  const [fresh, setFresh] = useState<string | null>(null)
  // The codes tab's own line: a code made or retired.
  const [codesNote, setCodesNote] = useState<string | null>(null)
  const made = (code: string, message: string) => { setCodesNote(message); setTab('codes'); setFresh(code) }

  // The payout account's answer, said in the "Where we pay you" card (the set-up card leaves once it is saved).
  const [accountNote, setAccountNote] = useState<string | null>(null)
  const [accountFocus, setAccountFocus] = useState(0)
  const accountTitle = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!accountFocus) return
    const t = requestAnimationFrame(() => accountTitle.current?.focus())
    return () => cancelAnimationFrame(t)
  }, [accountFocus])
  const accountSaved = (message: string) => { setAccountNote(message); setAccountFocus((n) => n + 1) }

  // The Wise form's open state and values belong to the page: it is shown in the set-up card while that is the
  // step, else under "Where we pay you", and a form open when the step changes moves with what was typed. Open, it
  // also widens its card (beside how it works it would be a narrow column).
  const [accountOpen, setAccountOpen] = useState(false)
  const accountForm = useState<PayoutValues>(() => emptyPayoutValues(view.account?.holder ?? view.me.name))
  const accountProps = {
    view, take, lastSignInAt, provider, note: accountNote, onSaved: accountSaved, onOpen: () => setAccountNote(null),
    open: accountOpen, setOpen: setAccountOpen, form: accountForm,
  }

  // The terms popup from "How it works".
  const [termsOpen, setTermsOpen] = useState(false)
  const [termsFrom, setTermsFrom] = useState<HTMLElement | null>(null)

  // Set-up finished during this visit: the set-up card stays where the partner is, its four segments full,
  // with the answer and the next thing to do (share), until they close it. Saving the Wise account in the
  // card moves the keyboard to its heading; a first code made last keeps the keyboard on the new code.
  const [doneNote, setDoneNote] = useState<string | null>(null)
  const [justDone, setJustDone] = useState(false)
  const lastNext = useRef(setup.next)
  useEffect(() => {
    if (lastNext.current && !setup.next) setJustDone(true)
    lastNext.current = setup.next
  }, [setup.next])
  useEffect(() => {
    if (!justDone || !doneNote) return
    const t = requestAnimationFrame(() => document.getElementById('ref-done-title')?.focus())
    return () => cancelAnimationFrame(t)
  }, [justDone, doneNote])
  const firstLive = view.codes.find((c) => c.state === 'active')
  // What to do now that set-up is done: share, unless no code works yet (paused by the partner, or by MAPL).
  const doneNext = firstLive ? 'You are ready: share your code with your guests.'
    : view.me.status !== 'active' ? 'Your codes are paused for now, as the note at the top says.'
    : view.codes.some((c) => c.state === 'paused') ? 'Resume a code under Codes to start sharing it.'
    : `${BRAND} has paused your codes for now. Write to ${CONTACT_EMAIL} to ask why.`

  // The dark card at the top: the next payout once anything is booked; before that, the code to share.
  // While the set-up card or its finished state is up, it waits (one next step at a time).
  const hero = active ? 'payout' : !setup.next && !justDone && share && view.me.status === 'active' ? 'code' : null
  const tabsShown = view.codes.length > 0 || active
  // "Where we pay you": everywhere but while the set-up card holds it (step 4). At step 3 only for a partner who
  // already has an account, or whose form was open when set-up moved back a step (a new partner sees one step).
  const accountShown = setup.next !== 'account' && (!setup.next || !!view.account || accountOpen)

  const how = (
    <section className="ref-card" aria-labelledby="ref-how-title" id="how">
      <div className="ref-card-head"><h2 className="ref-card-title" id="ref-how-title">How it works</h2></div>
      <div className="ref-card-body">
        <div className="ref-how-grid">
          <div className="ref-how-main"><Steps view={view} /></div>
          <div className="ref-how-side">
            <Example example={example} />
            <div className="ref-after">
              <TermsButton id="ref-terms-open" onOpen={(el) => { setTermsFrom(el); setTermsOpen(true) }}>The referral terms</TermsButton>
            </div>
            <p className="ref-hint ref-after-sm">Questions? Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
          </div>
        </div>
      </div>
    </section>
  )

  return (
    <>
      <div className="ref-head">
        <div className="ref-head-text">
          <h1 className="ref-h1 ref-h1--dash">Your referrals</h1>
          <p className="ref-sub">{view.me.name}{view.me.business ? ` · ${view.me.business}` : ''} · {BRAND}</p>
        </div>
        <ul className="ref-deal" aria-label="Your deal">
          <li>Guests save {view.me.discount}%</li>
          <li>You earn {percentText(view.me.percent)}</li>
        </ul>
      </div>
      {view.latest && <p className="ref-latest">{view.latest}</p>}
      {view.me.status === 'paused' && (
        <p className="ref-note" role="status">{BRAND} has paused your codes and payouts for now. Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> to ask why.</p>
      )}

      {setup.next && (
        <div className="ref-split">
          <section className="ref-card ref-setup" aria-labelledby="ref-setup-title">
            <div className="ref-card-body">
              <Progress done={setup.done} headingId="ref-setup-title" />
              <div className="ref-step-in" key={setup.next}>
                {setup.next === 'code'
                  ? <NewCode view={view} take={take} inputRef={codeInput} onMade={made} first />
                  : <AccountPanel {...accountProps} onSaved={setDoneNote} embedded />}
              </div>
            </div>
          </section>
          {how}
        </div>
      )}
      {!setup.next && justDone && (
        <section className="ref-card ref-setup ref-done" aria-labelledby="ref-done-title">
          <div className="ref-card-body ref-step-in">
            <Progress done={setup.done} headingId="ref-done-title" />
            <p className="ref-card-lead">{doneNote ? `${doneNote} ` : ''}{doneNext}</p>
            {firstLive && <ShareFirst code={firstLive.code} discount={view.me.discount} />}
            <div className="ref-actions ref-after-sm">
              <button type="button" className="ref-text-btn" onClick={() => {
                setJustDone(false)
                setDoneNote(null)
                // The card at the top takes its place; the keyboard goes to it, else to the codes.
                requestAnimationFrame(() => (document.getElementById('ref-hero-title') ?? document.getElementById('ref-panel-codes'))?.focus())
              }}>Close</button>
            </div>
          </div>
        </section>
      )}

      {hero === 'payout' && <Overview view={view} share={setup.next ? null : share} />}
      {hero === 'code' && share && <CodeHero code={share} discount={view.me.discount} percent={view.me.percent} />}

      {tabsShown && (
        <Tabs view={view} tab={tab} setTab={setTab}>
          {{
            codes: view.codes.length > 0
              ? <Codes view={view} take={take} fresh={fresh} onFocused={() => setFresh(null)} note={codesNote} setNote={setCodesNote} onMade={made} />
              : <p className="ref-empty-text">Your codes will show here once you make one.</p>,
            bookings: <Bookings view={view} shareHere={hero !== 'code'} />,
            payouts: <Payouts view={view} />,
          }}
        </Tabs>
      )}

      {accountShown && (
        <div className={accountOpen || setup.next ? 'ref-split ref-split--wide' : 'ref-split ref-split--foot'}>
          <section className="ref-card" aria-labelledby="ref-account-title" id="account">
            <div className="ref-card-head"><h2 className="ref-card-title" id="ref-account-title" ref={accountTitle} tabIndex={-1}>Where we pay you</h2></div>
            <div className="ref-card-body"><AccountPanel {...accountProps} /></div>
          </section>
          {!setup.next && how}
        </div>
      )}

      <TermsDialog open={termsOpen} terms={terms} returnTo={termsFrom} onClose={() => setTermsOpen(false)} />
    </>
  )
}

/* ── The card at the top ─────────────────────────────────────────────── */

/** Share a code from a button: the sheet, or the words copied, said in a line under it. */
function useShare(code: string | null, discount: number) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  async function go() {
    if (!code) return
    const out = await shareText(shareMessage(code, discount))
    window.clearTimeout(timer.current)
    if (out === 'copied') {
      setState('copied')
      timer.current = window.setTimeout(() => setState('idle'), 2400)
    } else setState(out === 'failed' ? 'failed' : 'idle')
  }
  return { state, go }
}

/** The next payout: the one large figure, the day, where it goes or what holds it, and Share. */
function Overview({ view, share }: { view: ReferrerView; share: CodeView | null }) {
  const n = view.next
  const due = n.amountCents > 0 && !n.block
  const held = n.amountCents > 0 && !!n.block
  const s = useShare(share?.code ?? null, view.me.discount)
  const note =
    n.block === 'paused' ? `Paused by ${BRAND}.`
    : n.block === 'no_account' ? 'Add your Wise account to be paid.'
    : n.block === 'account_hold' ? `Your new account starts receiving payouts ${shortDay(n.holdUntilDay ?? n.day, view.today)}.`
    : n.block === 'earlier_payout' ? 'On hold while we sort out an earlier payout.'
    : n.block === 'below_minimum' ? 'Under US$1, so it waits for the next payout.'
    : due && view.account ? `To your Wise account ending ${view.account.last4}, free.`
    : 'Nothing due yet. Payouts go on the 1st of each month, once trips have happened.'
  const chip = due ? dayText(n.day, { weekday: true, todayYmd: view.today }) : held ? 'On hold' : null
  return (
    <div className="ref-overview">
      <section className={held ? 'ref-hero ref-hero--held' : 'ref-hero'} aria-labelledby="ref-hero-title">
        <ArtNote />
        <div className="ref-hero-top">
          <h2 className="ref-hero-eyebrow" id="ref-hero-title" tabIndex={-1}>Next payout</h2>
          {chip && <span className="ref-hero-chip">{chip}</span>}
        </div>
        <p className="ref-hero-value">{usd(n.amountCents)}</p>
        <p className="ref-hero-note">{note}</p>
        {share && view.me.status === 'active' && (
          <div className="ref-hero-act">
            <button type="button" className="ref-hero-btn" data-done={s.state === 'copied' || undefined} onClick={s.go} aria-describedby="ref-share-says">
              {s.state === 'copied' ? <IconCheck /> : <IconShare />}
              <Swap on={s.state === 'copied'} off={`Share ${share.code}`} onText="Message copied" />
            </button>
            <p className={s.state === 'failed' ? 'ref-hero-status ref-hero-status--error' : 'ref-hero-status'} role="status">
              {s.state === 'copied' ? 'Paste it wherever you share with guests.' : s.state === 'failed' ? `Sharing did not work here. The code is ${share.code}.` : ''}
            </p>
            <ShareSays code={share.code} discount={view.me.discount} />
          </div>
        )}
      </section>
      <dl className="ref-tiles">
        <div className={view.totals.waitingCents > 0 ? 'ref-tile ref-tile--coming' : 'ref-tile'}>
          <dt>Coming to you</dt>
          <dd className="ref-tile-value">{usd(view.totals.waitingCents)}</dd>
          <dd className="ref-tile-note">{due && view.totals.waitingCents === n.amountCents ? 'All of it in the next payout' : 'Including the next payout'}</dd>
        </div>
        <div className="ref-tile ref-tile--paid">
          <dt>Paid to you</dt>
          <dd className="ref-tile-value">{usd(view.totals.paidCents)}</dd>
          <dd className="ref-tile-note">Since you joined</dd>
        </div>
      </dl>
    </div>
  )
}

/** What Share sends, word for word, so a partner knows what their guests will read (it says they earn from it). */
function ShareSays({ code, discount }: { code: string; discount: number }) {
  return <p className="ref-hero-says" id="ref-share-says">Share sends: &ldquo;{shareMessage(code, discount)}&rdquo;</p>
}

/** Before the first booking: the code to share, large, with Share and Copy code. */
function CodeHero({ code, discount, percent }: { code: CodeView; discount: number; percent: number }) {
  const s = useShare(code.code, discount)
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  async function copy() {
    const ok = await copyText(code.code)
    window.clearTimeout(timer.current)
    setCopied(ok ? 'copied' : 'failed')
    if (ok) timer.current = window.setTimeout(() => setCopied('idle'), 2400)
  }
  const status = s.state === 'copied' ? 'Message copied. Paste it wherever you share with guests.'
    : s.state === 'failed' || copied === 'failed' ? `That did not work here. The code is ${code.code}.`
    : copied === 'copied' ? `${code.code} copied.` : ''
  return (
    <section className="ref-hero ref-hero--code" aria-labelledby="ref-hero-title">
      <ArtTicket />
      <div className="ref-hero-main">
        <h2 className="ref-hero-eyebrow" id="ref-hero-title" tabIndex={-1}>Your code</h2>
        <p className="ref-hero-code"><span className="ref-hero-ticket">{code.code}</span></p>
        <p className="ref-hero-note">Your guests save {discount}% with it at checkout, and you earn {percentText(percent)} of what they pay. Share it to earn your first commission.</p>
        <ShareSays code={code.code} discount={discount} />
      </div>
      <div className="ref-hero-act">
        <div className="ref-hero-btns">
          <button type="button" className="ref-hero-btn" data-done={s.state === 'copied' || undefined} onClick={s.go} aria-describedby="ref-share-says">
            {s.state === 'copied' ? <IconCheck /> : <IconShare />}
            <Swap on={s.state === 'copied'} off={`Share ${code.code}`} onText="Message copied" />
          </button>
          <button type="button" className="ref-hero-btn ref-hero-btn--ghost" data-done={copied === 'copied' || undefined} onClick={copy}>
            {copied === 'copied' ? <IconCheck /> : <IconCopy />}
            <Swap on={copied === 'copied'} off="Copy code" onText="Copied" />
          </button>
        </div>
        <p className={s.state === 'failed' || copied === 'failed' ? 'ref-hero-status ref-hero-status--error' : 'ref-hero-status'} role="status">{status}</p>
      </div>
    </section>
  )
}

/* ── Tabs ────────────────────────────────────────────────────────────── */

/**
 * Codes, Bookings and Payouts: the driver portal's pill tabs, each carrying its count. The WAI-ARIA tabs
 * pattern: one tab in the Tab order, arrow keys (and Home, End) move between them and show their panel.
 * Every panel stays mounted, so a half-typed code or an opened list survives a switch.
 */
function Tabs({ view, tab, setTab, children }: { view: ReferrerView; tab: Tab; setTab: (t: Tab) => void; children: Record<Tab, React.ReactNode> }) {
  const live = view.codes.filter((c) => c.state !== 'retired').length
  const count: Record<Tab, number> = { codes: live, bookings: view.earnings.length, payouts: view.payouts.length }
  const label: Record<Tab, string> = { codes: 'Codes', bookings: 'Bookings', payouts: 'Payouts' }
  function onKey(e: React.KeyboardEvent<HTMLButtonElement>) {
    const i = TABS.indexOf(tab)
    const to = e.key === 'ArrowRight' ? TABS[(i + 1) % TABS.length]
      : e.key === 'ArrowLeft' ? TABS[(i + TABS.length - 1) % TABS.length]
      : e.key === 'Home' ? TABS[0]
      : e.key === 'End' ? TABS[TABS.length - 1]
      : null
    if (!to) return
    e.preventDefault()
    setTab(to)
    focusSoon(`ref-tab-${to}`)
  }
  return (
    <div className="ref-tabbed">
      <div className="ref-tabs" role="tablist" aria-label="Your referrals">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" id={`ref-tab-${t}`} aria-selected={tab === t} aria-controls={`ref-panel-${t}`}
            tabIndex={tab === t ? 0 : -1} className="ref-tab" onClick={() => setTab(t)} onKeyDown={onKey}>
            {label[t]}<span className="ref-tab-count" aria-hidden="true">{count[t]}</span>
            <span className="sr-only">, {count[t]}</span>
          </button>
        ))}
      </div>
      {TABS.map((t) => (
        <div key={t} role="tabpanel" id={`ref-panel-${t}`} aria-labelledby={`ref-tab-${t}`} tabIndex={-1} hidden={tab !== t} className="ref-panel">
          {children[t]}
        </div>
      ))}
    </div>
  )
}

/* ── Codes ───────────────────────────────────────────────────────────── */

function stateChip(c: CodeView) {
  switch (c.state) {
    case 'active': return <span className="ref-chip ref-chip--good">Live</span>
    case 'paused': return <span className="ref-chip ref-chip--off">Paused</span>
    case 'held': return <span className="ref-chip ref-chip--wait">Paused by MAPL</span>
    case 'retired': return <span className="ref-chip ref-chip--off">Retired</span>
  }
}

function Codes({ view, take, fresh, onFocused, note, setNote, onMade }: {
  view: ReferrerView
  take: Take
  fresh: string | null
  onFocused: () => void
  note: string | null
  setNote: (s: string | null) => void
  onMade: (code: string, message: string) => void
}) {
  const live = view.codes.filter((c) => c.state !== 'retired')
  const retired = view.codes.filter((c) => c.state === 'retired')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmRetire, setConfirmRetire] = useState<string | null>(null)
  const [rowStatus, setRowStatus] = useState<{ id: string; text: string; error?: boolean } | null>(null)
  // A copy is confirmed on the button itself for a moment, and said once to a screen reader.
  const [copied, setCopied] = useState<{ id: string; what: 'code' | 'message' } | null>(null)
  const [said, setSaid] = useState('')
  const timers = useRef<number[]>([])
  const [glow, setGlow] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({})
  const addId = useId()
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), [])
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)) }

  function flash(c: CodeView, what: 'code' | 'message', words: string | null) {
    setCopied({ id: c.id, what })
    later(() => setCopied((x) => (x && x.id === c.id && x.what === what ? null : x)), 2400)
    if (!words) return
    // Cleared first, so the same words said twice are heard twice.
    setSaid('')
    later(() => setSaid(words), 60)
  }

  async function act(c: CodeView, action: 'pause' | 'resume' | 'retire') {
    if (busyId) return
    setBusyId(c.id)
    setRowStatus(null)
    setNote(null)
    const r = await call('/api/referrals', { action: 'code_status', id: c.id, action2: action })
    setBusyId(null)
    setConfirmRetire(null)
    const ok = take(r)
    if (ok && action === 'retire') {
      // The card leaves the list (and its status line with it), so the answer is said under the list.
      setNote(`${c.code} is retired. Nobody can use it now. Bookings already made with it still count.`)
      focusSoon('ref-panel-codes')
      return
    }
    if (ok) {
      setRowStatus({ id: c.id, text: action === 'pause' ? `${c.code} is paused. Guests cannot use it until you resume it.` : `${c.code} works again.` })
    } else {
      setRowStatus({ id: c.id, text: (r.json.error as string) ?? 'That did not save. Try again.', error: true })
    }
    // Focus stays with the control that was used (it is the same button after a pause or a resume).
    focusSoon(action === 'retire' ? `ref-retire-${c.id}` : `ref-toggle-${c.id}`)
  }

  async function copyCode(c: CodeView) {
    setRowStatus(null)
    if (await copyText(c.code)) flash(c, 'code', `${c.code} copied.`)
    else setRowStatus({ id: c.id, text: `Copy did not work here. The code is ${c.code}.`, error: true })
  }

  async function share(c: CodeView) {
    setRowStatus(null)
    const out = await shareText(shareMessage(c.code, view.me.discount))
    if (out === 'copied') {
      // The card's own line says it (it is a live region too), so the hidden one is cleared and stays quiet:
      // said once, not twice, and no earlier "copied" left in it.
      setSaid('')
      flash(c, 'message', null)
      setRowStatus({ id: c.id, text: 'Message copied. Paste it wherever you share with guests.' })
    } else if (out === 'failed') {
      setRowStatus({ id: c.id, text: `Sharing did not work here. The code is ${c.code}.`, error: true })
    }
  }

  // The new code's card takes the keyboard once the fresh view has it, and glows once.
  useEffect(() => {
    if (!fresh) return
    const c = view.codes.find((x) => x.code === fresh)
    if (!c) return
    rowRefs.current[c.id]?.focus()
    setGlow(c.id)
    later(() => setGlow((g) => (g === c.id ? null : g)), 2600)
    onFocused()
  }, [fresh, view.codes]) // eslint-disable-line react-hooks/exhaustive-deps

  const paused = view.me.status !== 'active'
  const full = live.length >= view.maxCodes
  const on = (c: CodeView, what: 'code' | 'message') => copied?.id === c.id && copied.what === what

  return (
    <>
      <h2 className="sr-only" id="ref-codes-title">Your codes</h2>
      <p className="ref-panel-meta">{live.length} of {view.maxCodes} codes. Make one for each place you share, to see which works best.</p>
      <p className="sr-only" role="status">{said}</p>
      {live.length > 0 && (
        <ul className="ref-codes">
          {live.map((c) => (
            <li key={c.id} className={`ref-code${c.state === 'active' ? '' : ' ref-code--off'}${glow === c.id ? ' ref-code--new' : ''}`} tabIndex={-1} ref={(el) => { rowRefs.current[c.id] = el }}
              aria-labelledby={[`ref-code-${c.id}`, `ref-code-${c.id}-state`, c.label ? `ref-code-${c.id}-label` : ''].filter(Boolean).join(' ')}>
              <div className="ref-code-top">
                <span className={`ref-ticket${c.state === 'active' ? '' : ' ref-ticket--off'}`}><span className="ref-code-name" id={`ref-code-${c.id}`}>{c.code}</span></span>
                <span id={`ref-code-${c.id}-state`}>{stateChip(c)}</span>
              </div>
              {c.label && <p className="ref-code-label" id={`ref-code-${c.id}-label`}>{c.label}</p>}
              {c.bookings === 0 ? (
                <p className="ref-code-stats">No bookings yet.</p>
              ) : (
                <dl className="ref-code-figs">
                  <div><dt>Bookings</dt><dd>{c.bookings}</dd></div>
                  <div><dt>Guests saved</dt><dd>{usd(c.guestsSavedCents)}</dd></div>
                  <div><dt>You earned</dt><dd>{usd(c.earnedCents)}</dd></div>
                </dl>
              )}
              {c.state === 'paused' && <p className="ref-code-off">Guests cannot use it until you resume it.</p>}
              {c.state === 'held' && <p className="ref-code-off">{BRAND} has paused this code. Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> to ask why.</p>}
              {/* The card's actions, its retire question and its answer: one block, so an empty answer line takes no room. */}
              <div className="ref-code-foot">
                <div className="ref-code-actions">
                  {c.state === 'active' && (
                    // Only a code guests can use is offered for sharing.
                    <span className="ref-share">
                      <button type="button" className="ref-pill ref-pill--main" data-done={on(c, 'message') || undefined} onClick={() => share(c)}>
                        {on(c, 'message') ? <IconCheck /> : <IconShare />}
                        <Swap on={on(c, 'message')} off="Share" onText="Copied" /><span className="sr-only"> {c.code}</span>
                      </button>
                      <button type="button" className="ref-pill" data-done={on(c, 'code') || undefined} onClick={() => copyCode(c)}>
                        {on(c, 'code') ? <IconCheck /> : <IconCopy />}
                        <Swap on={on(c, 'code')} off="Copy code" onText="Copied" /><span className="sr-only"> {c.code}</span>
                      </button>
                    </span>
                  )}
                  {confirmRetire !== c.id && (
                    // Managing the code: one group, so Pause or Resume and Retire wrap together, never apart.
                    <span className="ref-manage">
                      {(c.state === 'active' || c.state === 'paused') && (
                        <button type="button" id={`ref-toggle-${c.id}`} className="ref-text-btn ref-text-btn--quiet" onClick={() => act(c, c.state === 'active' ? 'pause' : 'resume')} aria-disabled={busyId ? true : undefined}>
                          {c.state === 'active' ? 'Pause' : 'Resume'}<span className="sr-only"> {c.code}</span>
                        </button>
                      )}
                      <button type="button" id={`ref-retire-${c.id}`} className="ref-text-btn ref-text-btn--quiet" onClick={() => { setConfirmRetire(c.id); setRowStatus(null); focusSoon(`ref-keep-${c.id}`) }}>Retire<span className="sr-only"> {c.code}</span></button>
                    </span>
                  )}
                </div>
                {confirmRetire === c.id && (
                  // The question in place of Pause and Retire, the safe answer focused first.
                  <div className="ref-retire-ask" role="group" aria-labelledby={`ref-retire-q-${c.id}`}>
                    <p className="ref-hint" id={`ref-retire-q-${c.id}`}>Retire {c.code} for good? Nobody can use it again.</p>
                    <button type="button" className="ref-text-btn ref-text-btn--danger" onClick={() => act(c, 'retire')} aria-disabled={busyId ? true : undefined}>Yes, retire it</button>
                    <button type="button" id={`ref-keep-${c.id}`} className="ref-text-btn" onClick={() => { setConfirmRetire(null); focusSoon(`ref-retire-${c.id}`) }}>Keep it</button>
                  </div>
                )}
                <p className={rowStatus?.id === c.id && rowStatus.error ? 'ref-status ref-status--error' : 'ref-status'} role="status">
                  {rowStatus?.id === c.id ? rowStatus.text : ''}
                </p>
              </div>
            </li>
          ))}
          {!paused && !full && (
            // Making another code: the last card in the grid; open, its form takes the whole row.
            <li className={adding ? 'ref-code-add is-open' : 'ref-code-add'}>
              {adding ? (
                <div className="ref-card ref-new-card">
                  <div className="ref-card-body">
                    <NewCode view={view} take={take} autoFocus
                      onMade={(code, message) => { setAdding(false); onMade(code, message) }}
                      onCancel={() => { setAdding(false); focusSoon(addId) }} />
                  </div>
                </div>
              ) : (
                <button type="button" id={addId} className="ref-add" onClick={() => { setAdding(true); setNote(null) }}>
                  <IconPlus />Make another code
                </button>
              )}
            </li>
          )}
        </ul>
      )}
      <p className="ref-status" role="status">{note ?? ''}</p>
      {live.length > 0 && (paused || full) && (
        <p className="ref-note ref-note--plain ref-after">
          {paused ? 'New codes cannot be made while your referrals are paused.' : `You have ${view.maxCodes} codes, the most you can hold. Retire one to make room for another.`}
        </p>
      )}
      {retired.length > 0 && (
        <details className="ref-retired">
          <summary>Retired codes ({retired.length})</summary>
          <ul className="ref-list ref-after-sm">
            {retired.map((c) => (
              <li key={c.id} className="ref-item">
                <span className="ref-item-what">{c.code}</span>
                <span className="ref-item-amount">{usd(c.earnedCents)}</span>
                <span className="ref-item-sub">{c.bookings} booking{c.bookings === 1 ? '' : 's'}{c.retiredAt ? ` · retired ${shortDay(c.retiredAt.slice(0, 10), view.today)}` : ''}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

function NewCode({ view, take, inputRef, onMade, first = false, autoFocus = false, onCancel }: {
  view: ReferrerView
  take: Take
  inputRef?: React.RefObject<HTMLInputElement>
  onMade: (code: string, message: string) => void
  /** The first code, in the set-up card: no heading of its own (the step names it), and ideas to start from. */
  first?: boolean
  autoFocus?: boolean
  onCancel?: () => void
}) {
  const id = useId()
  const own = useRef<HTMLInputElement>(null)
  const codeInput = inputRef ?? own
  const [code, setCode] = useState('')
  const [label, setLabel] = useState('')
  const [check, setCheck] = useState<{ code: string; available: boolean; message: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const norm = normalizeReferralCode(code)
  const live = view.codes.filter((c) => c.state !== 'retired').length
  const full = live >= view.maxCodes
  const paused = view.me.status !== 'active'
  const hadCodes = view.codes.length > 0

  useEffect(() => { if (autoFocus) codeInput.current?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Is it free? Asked a moment after typing stops, only for a code the rules allow.
  useEffect(() => {
    setCheck(null)
    if (!norm || codeProblem(norm)) return
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/referrals?check=${encodeURIComponent(norm)}`, { credentials: 'same-origin' })
        if (res.ok) setCheck(await res.json())
      } catch { /* the create answers anyway */ }
    }, 450)
    return () => clearTimeout(t)
  }, [norm])

  const problem = norm && codeProblem(norm)
  const liveMsg = error ?? (problem ? codeProblemMessage(problem) : check && check.code === norm && !check.available ? check.message : null)
  const good = !liveMsg && check && check.code === norm && check.available ? `${norm} is free.` : null

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const p = codeProblem(norm)
    if (p) { setError(codeProblemMessage(p)); codeInput.current?.focus(); return }
    setBusy(true)
    setError(null)
    const r = await call('/api/referrals', { action: 'create_code', code: norm, label })
    setBusy(false)
    if (r.ok) {
      take(r)
      setCode('')
      setLabel('')
      setCheck(null)
      onMade(norm, (r.json.message as string) ?? `${norm} is ready.`)
      return
    }
    if (r.status === 401) { take(r); return }
    setError((r.json.error as string) ?? 'That code did not save. Try again.')
    codeInput.current?.focus()
  }

  if (paused) return <p className="ref-note ref-note--plain">New codes cannot be made while your referrals are paused.</p>
  if (full) return <p className="ref-note ref-note--plain">You have {view.maxCodes} codes, the most you can hold. Retire one to make room for another.</p>

  return (
    <form className={first ? 'ref-new ref-new--first' : 'ref-new'} onSubmit={submit} noValidate aria-label={first ? 'Create a code' : 'Make another code'}>
      {first ? (
        <p className="ref-card-lead">
          {hadCodes ? 'Your retired codes no longer work, so make a new one. ' : ''}Your guests type it at checkout and save {view.me.discount}%. Pick something short that is easy to say and spell.
        </p>
      ) : (
        <>
          <p className="ref-card-ask">Make another code</p>
          <p className="ref-hint ref-before">Make one for each place you share it, like your welcome book or WhatsApp, to see which one works best.</p>
        </>
      )}
      <div className="ref-new-row">
        <div className="ref-field">
          <label className="ref-label" htmlFor={`${id}-code`}>Code</label>
          <input ref={codeInput} id={`${id}-code`} className="ref-input ref-input--code" type="text" value={code} maxLength={24}
            autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="For example, VILLA5"
            onChange={(e) => { setCode(e.target.value); setError(null) }}
            aria-invalid={liveMsg ? true : undefined} aria-describedby={`${id}-hint ${id}-msg`} />
          <p className="ref-hint" id={`${id}-hint`}>4 to 16 letters and numbers.</p>
        </div>
        <div className="ref-field">
          <label className="ref-label" htmlFor={`${id}-label`}>Where you&rsquo;ll share it <span className="ref-opt">(optional)</span></label>
          <input id={`${id}-label`} className="ref-input" type="text" value={label} maxLength={LABEL_MAX_LENGTH} placeholder="For example, welcome book"
            onChange={(e) => setLabel(e.target.value)} aria-describedby={`${id}-label-hint`} />
          <p className="ref-hint" id={`${id}-label-hint`}>Only you see this.</p>
        </div>
      </div>
      <p id={`${id}-msg`} className={liveMsg ? 'ref-error' : good ? 'ref-good' : 'ref-status'} role="status">{liveMsg ?? good ?? ''}</p>
      {first && !hadCodes && view.suggestions.length > 0 && !code && (
        <p className="ref-suggest">
          Ideas:
          {view.suggestions.map((s) => (
            <button key={s} type="button" onClick={() => { setCode(s); codeInput.current?.focus() }} aria-label={`Use ${s}`}>{s}</button>
          ))}
        </p>
      )}
      <div className="ref-actions ref-actions--stack ref-after">
        <button type="submit" className="btn-primary ref-btn" aria-disabled={busy || !!problem || undefined} data-busy={busy ? '' : undefined}>
          {busy ? 'Creating' : 'Create code'}
        </button>
        {onCancel && <button type="button" className="ref-text-btn" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  )
}

/* ── Bookings and payouts ────────────────────────────────────────────── */

function earningState(e: EarningView, today: string): { chip: React.ReactNode; text: string } {
  switch (e.status) {
    case 'upcoming': return { chip: <span className="ref-chip ref-chip--wait">After the trip</span>, text: e.payDay ? `In the payout on ${dayText(e.payDay, { weekday: true, todayYmd: today })}, once the trip has happened.` : 'In a payout once the trip has happened.' }
    case 'ready': return { chip: <span className="ref-chip ref-chip--good">Ready</span>, text: e.payDay ? `In the payout on ${dayText(e.payDay, { weekday: true, todayYmd: today })}.` : 'In the next payout.' }
    case 'sending': return { chip: <span className="ref-chip ref-chip--wait">Being paid</span>, text: 'On its way to your Wise account.' }
    case 'paid': return { chip: <span className="ref-chip ref-chip--good">Paid</span>, text: e.paidDay ? `Paid ${dayText(e.paidDay, { todayYmd: today })}.` : 'Paid.' }
    case 'held': return { chip: <span className="ref-chip ref-chip--wait">On hold</span>, text: 'The guest asked to cancel. If the trip goes ahead, it counts.' }
    case 'cancelled': return { chip: <span className="ref-chip ref-chip--off">Cancelled</span>, text: 'The booking was refunded, so there is no commission.' }
    case 'void': return { chip: <span className="ref-chip ref-chip--off">Not counted</span>, text: e.note ? (/[.!?]$/.test(e.note) ? e.note : `${e.note}.`) : `${BRAND} did not count this booking.` }
    case 'check': return { chip: <span className="ref-chip ref-chip--wait">Being checked</span>, text: 'We are checking this booking. Nothing is lost.' }
  }
}

function EarningItem({ e, today }: { e: EarningView; today: string }) {
  const s = earningState(e, today)
  const group = earningGroup(e.status)
  return (
    <li className={`ref-bk ref-bk--${group}`}>
      <div className="ref-bk-top">
        <p className="ref-bk-what">{e.what}</p>
        {group === 'none' ? (
          // Not earned: the figure stays for reference, struck and quiet, and said in words to a screen reader.
          <p className="ref-bk-get ref-bk-get--none"><span className="ref-bk-get-k">Not earned</span><s>{usd(e.commissionCents)}</s></p>
        ) : (
          <p className="ref-bk-get"><span className="ref-bk-get-k">{group === 'paid' ? 'You got' : 'You get'}</span>{usd(e.commissionCents)}</p>
        )}
      </div>
      <p className="ref-bk-sub"><span>{e.days} · {e.code}</span><span>Guest paid {usd(e.guestPaidCents)} · {e.capped ? 'less than ' : ''}{percentText(e.percent)}{e.capped ? ' (the guest also used a reward)' : ''}</span></p>
      <p className="ref-bk-state">{s.chip}<span>{s.text}</span></p>
    </li>
  )
}

/** Paid bookings shown before "Show all": the newest few, the rest one tap away. */
const PAID_SHOWN = 6
/** The view carries a partner's newest 200 bookings (lib/referrals/ledger composeReferrerView). */
const EARNINGS_SHOWN = 200

function Bookings({ view, shareHere }: { view: ReferrerView; /** False while the card at the top already offers the code to share. */ shareHere: boolean }) {
  const [allPaid, setAllPaid] = useState(false)
  const coming = view.earnings.filter((e) => earningGroup(e.status) === 'coming')
  const paid = view.earnings.filter((e) => earningGroup(e.status) === 'paid')
  const none = view.earnings.filter((e) => earningGroup(e.status) === 'none')
  const paidShown = allPaid ? paid : paid.slice(0, PAID_SHOWN)
  const firstLive = leadCode(view.codes)
  // Each group's total is the sum of the bookings it lists (the same as the figures above until a partner has more
  // than the newest 200 the page carries, when the tab says so).
  const sum = (list: EarningView[]) => list.reduce((t, e) => t + e.commissionCents, 0)
  const newest = view.earnings.length >= EARNINGS_SHOWN
  return (
    <>
      <h2 className="sr-only" id="ref-bookings-title">Bookings with your codes</h2>
      {view.earnings.length === 0 ? (
        <div className="ref-empty">
          <p className="ref-empty-title">Your first booking will show here</p>
          <p className="ref-empty-text">
            When a guest books with {firstLive ? <>your code <strong className="ref-code-inline">{firstLive.code}</strong></> : 'one of your codes'}, you will see what they booked, what you earn, and the day it is paid.
          </p>
          {firstLive && shareHere && <ShareFirst code={firstLive.code} discount={view.me.discount} />}
        </div>
      ) : (
        <>
          {newest && <p className="ref-panel-meta">Your newest {EARNINGS_SHOWN} bookings.</p>}
          {coming.length > 0 && (
            <div className="ref-group" role="group" aria-labelledby="ref-g-coming">
              <h3 className="ref-group-title" id="ref-g-coming"><span>Coming to you</span><span className="ref-group-total">{usd(sum(coming))}</span></h3>
              <ul className="ref-bks">{coming.map((e) => <EarningItem key={e.id} e={e} today={view.today} />)}</ul>
            </div>
          )}
          {paid.length > 0 && (
            <div className="ref-group" role="group" aria-labelledby="ref-g-paid">
              <h3 className="ref-group-title" id="ref-g-paid"><span>Paid to you</span><span className="ref-group-total">{usd(sum(paid))}</span></h3>
              <ul className="ref-bks">{paidShown.map((e) => <EarningItem key={e.id} e={e} today={view.today} />)}</ul>
              {!allPaid && paid.length > PAID_SHOWN && (
                <div className="ref-more"><button type="button" className="ref-text-btn" onClick={() => setAllPaid(true)}>Show all {paid.length} paid bookings</button></div>
              )}
            </div>
          )}
          {none.length > 0 && (
            <details className="ref-group ref-group--none">
              <summary>Not earned ({none.length})</summary>
              <ul className="ref-bks ref-after-sm">{none.map((e) => <EarningItem key={e.id} e={e} today={view.today} />)}</ul>
            </details>
          )}
        </>
      )}
    </>
  )
}

/** The empty bookings list's one action: share the lead live code (the sheet, or the words copied). */
function ShareFirst({ code, discount }: { code: string; discount: number }) {
  const s = useShare(code, discount)
  return (
    <>
      <div className="ref-actions ref-after">
        <button type="button" className="ref-pill ref-pill--main" data-done={s.state === 'copied' || undefined} onClick={s.go}>
          {s.state === 'copied' ? <IconCheck /> : <IconShare />}
          <Swap on={s.state === 'copied'} off={`Share ${code}`} onText="Message copied" />
        </button>
      </div>
      <p className={s.state === 'failed' ? 'ref-status ref-status--error' : 'ref-status'} role="status">
        {s.state === 'copied' ? 'Paste it wherever you share with guests.' : s.state === 'failed' ? `Sharing did not work here. The code is ${code}.` : ''}
      </p>
    </>
  )
}

function payoutChip(p: PayoutView) {
  switch (p.state) {
    case 'sent': return <span className="ref-chip ref-chip--good">Sent</span>
    case 'on_its_way': return <span className="ref-chip ref-chip--wait">On its way</span>
    case 'needs_attention': return <span className="ref-chip ref-chip--wait">Being checked</span>
    case 'returned': return <span className="ref-chip ref-chip--bad">Came back</span>
    case 'failed': return <span className="ref-chip ref-chip--off">Not sent</span>
  }
}

function Payouts({ view }: { view: ReferrerView }) {
  const n = view.next
  // The payout to come, above the ones sent: only when it will go (an account, nothing holding it).
  const scheduled = n.amountCents > 0 && !n.block && view.account ? view.account : null
  return (
    <>
      <h2 className="sr-only" id="ref-payouts-title">Payouts</h2>
      {!scheduled && view.payouts.length === 0 ? (
        <div className="ref-empty">
          <p className="ref-empty-title">No payouts yet</p>
          <p className="ref-empty-text">We pay on the 1st of each month for trips that have happened, free, into your Wise account.</p>
        </div>
      ) : (
        <ul className="ref-bks">
          {scheduled && (
            <li className="ref-bk ref-bk--coming">
              <div className="ref-bk-top">
                <p className="ref-bk-what">{dayText(n.day, { weekday: true, todayYmd: view.today })}</p>
                <p className="ref-bk-get">{usd(n.amountCents)}</p>
              </div>
              <p className="ref-bk-sub">To your Wise account ending {scheduled.last4}</p>
              <p className="ref-bk-state"><span className="ref-chip ref-chip--good">Next</span><span>Planned for that morning.</span></p>
            </li>
          )}
          {view.payouts.map((p) => (
            <li key={p.id} className={`ref-bk ${p.state === 'sent' ? 'ref-bk--paid' : p.state === 'failed' ? 'ref-bk--none' : 'ref-bk--coming'}`}>
              <div className="ref-bk-top">
                <p className="ref-bk-what">{dayText(p.day, { todayYmd: view.today })}</p>
                <p className="ref-bk-get">{usd(p.amountCents)}</p>
              </div>
              <p className="ref-bk-sub">{p.trips} trip{p.trips === 1 ? '' : 's'} · Wise account ending {p.last4}</p>
              <p className="ref-bk-state">
                {payoutChip(p)}
                <span>{p.state === 'returned' ? 'Wise sent it back. We will be in touch.' : p.state === 'needs_attention' ? 'We are checking it with Wise.' : p.state === 'on_its_way' ? 'Wise usually delivers within seconds.' : 'In your Wise account.'}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/* ── Where we pay you ────────────────────────────────────────────────── */

export function AccountPanel({ view, take, lastSignInAt, provider, note, onSaved, onOpen, open, setOpen, form, embedded = false }: {
  view: ReferrerView
  take: Take
  lastSignInAt: string | null
  provider: 'google' | 'email'
  note: string | null
  onSaved: (message: string) => void
  onOpen: () => void
  /** Kept by the page (see Dashboard), so the form survives moving between the set-up card and its own card. */
  open: boolean
  setOpen: (open: boolean) => void
  form: [PayoutValues, React.Dispatch<React.SetStateAction<PayoutValues>>]
  /** In the set-up card, as its fourth step. */
  embedded?: boolean
}) {
  // The server's word that the sign-in is too old, which outranks the clock here.
  const [reauth, setReauth] = useState(false)
  const a = view.account
  // A sign-in older than the server allows (with five minutes to spare) asks for a fresh one first.
  const fresh = useMemo(() => {
    const t = Date.parse(String(lastSignInAt ?? ''))
    return Number.isFinite(t) && Date.now() - t < (REAUTH_MAX_AGE_MINUTES - 5) * 60_000
  }, [lastSignInAt, open]) // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = view.totals.waitingCents
  const blank = () => emptyPayoutValues(a?.holder ?? view.me.name)
  // Opening starts from a blank form; Cancel closes it and drops what was typed (bank details never linger in memory).
  const start = () => { form[1](blank()); setOpen(true); onOpen() }
  const close = () => { setOpen(false); form[1](blank()) }

  // An email account signs in again through the site's own sign-in, which signs this session out first. A Google
  // account does it with Google's own button below (components/GoogleSignInButton), once the site has a Google client
  // of its own, and that too comes back here with a fresh session.
  const signInAgain = () => goToEmailSignIn('/referrals')

  async function save(values: PayoutAccountInput): Promise<SaveOutcome> {
    const r = await call('/api/referrals/payout-account', { ...values, currentLast4: a?.last4 ?? null })
    if (r.ok) {
      take(r)
      setOpen(false)
      onSaved(r.json.kind === 'changed'
        ? 'Saved. Your payouts now go to the new account, from three days after today. We emailed you about the change.'
        : 'Saved. We emailed you to confirm it. Payouts to it start three days from now.')
      return { ok: true }
    }
    if (r.status === 401 && !r.json.reauth) { window.location.assign('/referrals/login'); return { ok: false } }
    if (r.json.reauth) { setReauth(true); return { ok: false, reauth: true, message: (r.json.error as string) ?? null } }
    return { ok: false, errors: (r.json.errors as SaveOutcome['errors']) ?? null, message: (r.json.error as string) ?? null }
  }

  return (
    <>
      {a ? (
        <div className="ref-account">
          <span className="ref-account-mark" aria-hidden="true"><IconBank /></span>
          <span className="ref-account-main">Wise account ending {a.last4}</span>
          <span className="ref-account-sub">{a.holder} · {a.legalType === 'BUSINESS' ? "a business's account" : "a person's account"} · US dollars</span>
        </div>
      ) : !open && (
        <>
          {!embedded && <p className="ref-card-ask">Add your Wise account</p>}
          <p className="ref-card-lead">
            {waiting > 0 ? `You have ${usd(waiting)} waiting. ` : ''}We pay you on the 1st of each month into a Wise US-dollar account, free, and it arrives in seconds. No Wise account yet? Open one free at wise.com, then add US dollars.
          </p>
        </>
      )}
      {a?.onHold && a.holdUntil && (
        <p className="ref-note" role="status">For your safety, payouts to this account start {dayText(a.holdUntil.slice(0, 10), { weekday: true, todayYmd: view.today })}.</p>
      )}
      <p className="ref-status" role="status">{note ?? ''}</p>
      {open ? (
        fresh && !reauth ? (
          <PayoutAccountForm defaultHolder={a?.holder ?? view.me.name} changing={!!a} onSave={save} onCancel={close} values={form} />
        ) : (
          <>
            <p className="ref-note ref-note--plain">For your safety, sign in again before you change where you are paid. It takes a few seconds.</p>
            <div className="ref-actions ref-actions--stack">
              {provider === 'google' && GOOGLE_SIGN_IN_CLIENT_ID
                ? <GoogleSignInButton returnPath="/referrals" signOutFirst onProblem={() => window.location.assign('/referrals/login')} />
                : <button type="button" className="btn-primary ref-btn" onClick={signInAgain}>Sign in again</button>}
              <button type="button" className="ref-text-btn" onClick={close}>Cancel</button>
            </div>
          </>
        )
      ) : (
        <div className="ref-actions ref-actions--stack">
          {a
            ? <button type="button" className="ref-pill ref-btn" onClick={start}>Change account</button>
            : <button type="button" className="btn-primary ref-btn" onClick={start}>Add your Wise account</button>}
        </div>
      )}
    </>
  )
}
