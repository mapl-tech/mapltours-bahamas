'use client'

import { useState, useEffect, useRef, useId } from 'react'
import { languages, useI18n, detectLanguageByIP } from '@/lib/i18n'
import { requestConsentPrompt } from '@/lib/consent'
import { Check } from 'lucide-react'

/** The open menu's height: its heading, the list's 264px and the cookie row (measured 367px, Dec 12 2026). */
const MENU_HEIGHT = 368

export default function LanguageSwitcher({ variant = 'header', dark = false }: { variant?: 'header' | 'footer'; dark?: boolean }) {
  const { lang, setLang, t } = useI18n()
  const [open, setOpen] = useState(false)
  // The footer's menu opens up from its button, unless the button is too near the top of the window for it (a phone
  // scrolled just past the footer's start): then it drops down, so no row is ever off screen.
  const [up, setUp] = useState(true)
  // The button that opens this menu: where the keyboard goes back to when the cookie question, opened from here, is put away.
  const toggle = useRef<HTMLButtonElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const listId = useId()

  // An open list closes on Escape (the keyboard goes back to its button), on a tap or click outside it, and when
  // focus moves out of it (WCAG 2.1.2, 2.4.3). Escape is taken in the capture phase so that, inside the phone menu,
  // it closes only this list and not the menu around it.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      toggle.current?.focus({ preventScroll: true })
    }
    const outside = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  // Auto-detect by IP on first load
  useEffect(() => {
    const stored = localStorage.getItem('mapl-lang')
    if (!stored) {
      detectLanguageByIP().then(setLang)
    }
  }, [setLang])

  const isFooter = variant === 'footer'

  return (
    <div
      ref={wrap}
      data-dropdown
      // The menu is placed from this box, so it hugs the button. In the footer it was a full-width block, and the
      // menu, pinned to its right edge, opened at the far side of the page from its button (owner's screenshot,
      // Dec 12 2026, a 2560px window).
      style={{ position: 'relative', display: isFooter ? 'inline-block' : undefined }}
    >
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => {
          if (!open && toggle.current) {
            const r = toggle.current.getBoundingClientRect()
            setUp(r.top >= MENU_HEIGHT + 16 || r.top > window.innerHeight - r.bottom)
          }
          setOpen(!open)
        }}
        className={isFooter ? 'tap-target' : 'tap-target-down'}
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: isFooter ? '8px 14px' : '6px 12px',
          borderRadius: 9999,
          background: isFooter ? 'rgba(255,255,255,0.06)' : dark ? 'rgba(0,0,0,0.38)' : 'transparent',
          border: isFooter ? '1px solid rgba(255,255,255,0.1)' : dark ? '1px solid rgba(255,255,255,0.15)' : '1px solid var(--border)',
          cursor: 'pointer',
          color: isFooter ? 'var(--text-on-dark-2)' : dark ? 'white' : 'var(--text-secondary)',
          fontSize: 12, fontWeight: 500, fontFamily: 'var(--font-dm-sans)',
          transition: 'all 0.15s ease',
        }}
      >
        {/* Named for what it does, with the visible currency inside the name (WCAG 2.5.3). */}
        <span className="visually-hidden">{t('Language and currency')}: </span>
        <span aria-hidden="true">{lang.flag}</span>
        <span>{lang.currency}</span>
      </button>

      {open && (
        <div id={listId} style={{
          position: 'absolute',
          [isFooter && up ? 'bottom' : 'top']: '100%',
          // The footer's button starts its row, so its menu opens from the button's left edge; the header's ends
          // its row, so its menu drops from the right edge.
          ...(isFooter ? { left: 0 } : { right: 0 }),
          marginTop: isFooter && up ? 0 : 8,
          marginBottom: isFooter && up ? 8 : 0,
          background: isFooter ? 'var(--bg-dark-warm)' : '#fff',
          border: isFooter ? '1px solid rgba(255,255,255,0.1)' : '1px solid var(--border)',
          borderRadius: 'var(--r-lg)',
          boxShadow: '0 12px 40px rgba(0,0,0,0.2)',
          padding: '6px 0',
          minWidth: 200,
          zIndex: 200,
        }}>
          <p style={{
            padding: '8px 16px 6px',
            fontSize: 12, fontWeight: 600, textTransform: 'uppercase',
            letterSpacing: '0.08em',
            color: isFooter ? 'var(--text-on-dark-2)' : 'var(--text-tertiary)', // 9.0:1 on --bg-dark-warm (was white at 0.3, 2.6:1)
            fontFamily: 'var(--font-dm-sans)',
          }}>
            {t('Language and currency')}
          </p>
          {/* The list scrolls by itself, so the row under it is always in view. */}
          <div style={{ maxHeight: 264, overflowY: 'auto' }}>
          {languages.map((l) => (
            <button
              key={l.code}
              type="button"
              aria-current={l.code === lang.code ? 'true' : undefined}
              onClick={() => { setLang(l); setOpen(false); toggle.current?.focus({ preventScroll: true }) }}
              style={{
                display: 'flex', alignItems: 'center', gap: 10,
                width: '100%', padding: '9px 16px',
                background: l.code === lang.code
                  ? isFooter ? 'rgba(255,255,255,0.06)' : 'var(--surface)'
                  : 'transparent',
                border: 'none', cursor: 'pointer',
                textAlign: 'left', fontFamily: 'var(--font-dm-sans)',
                transition: 'background 0.1s ease',
              }}
            >
              <span style={{ fontSize: 16 }}>{l.flag}</span>
              <div style={{ flex: 1 }}>
                <p style={{
                  fontSize: 13, fontWeight: l.code === lang.code ? 600 : 400,
                  color: isFooter ? '#fff' : 'var(--text-primary)',
                }}>
                  {l.name}
                </p>
                <p style={{
                  fontSize: 12, marginTop: 1,
                  color: isFooter ? 'var(--text-on-dark-2)' : 'var(--text-tertiary)', // was white at 0.4, 3.5:1
                }}>
                  {l.currencySymbol} {l.currency}
                </p>
              </div>
              {/* The chosen one is ticked in the accent (aria-current says it to a screen reader). It was a 6px green
                  dot, near invisible on the footer's dark ground, in the colour kept for success. */}
              {l.code === lang.code && (
                <Check size={16} strokeWidth={2.5} aria-hidden style={{ flexShrink: 0, color: isFooter ? 'var(--accent-on-dark)' : 'var(--accent)' }} />
              )}
            </button>
          ))}
          </div>
          {/* The way back to the cookie question from every page that has the
              navigation: several pages (transfers, contact, the account) have
              no footer, where the other "Cookie Preferences" is. This menu is
              the site's settings on those pages. */}
          <div style={{
            borderTop: isFooter ? '1px solid rgba(255,255,255,0.1)' : '1px solid var(--border)',
            marginTop: 6, paddingTop: 6,
          }}>
            <button
              type="button"
              data-cookie-preferences=""
              onClick={() => { setOpen(false); requestConsentPrompt(toggle.current) }}
              style={{
                display: 'flex', alignItems: 'center', width: '100%', minHeight: 44, padding: '0 16px',
                background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left',
                fontFamily: 'var(--font-dm-sans)', fontSize: 13, fontWeight: 500,
                color: isFooter ? '#fff' : 'var(--text-primary)',
              }}
            >
              {t('Cookie Preferences')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
