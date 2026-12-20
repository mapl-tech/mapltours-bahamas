'use client'

import { useState } from 'react'
import Image from 'next/image'
import { Send, Check } from 'lucide-react'
import { SOCIALS } from '@/components/Socials'
import { SITE_IMAGES, SITE_IMAGE_ALT, SITE_IMAGE_POSITION } from '@/lib/images'
import { BRAND, COUNTRY_SHORT } from '@/lib/region'
import { trackLead } from '@/lib/analytics'
import AskFirst from '@/components/AskFirst'

export default function ContactView() {
  const [sent, setSent] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', email: '', message: '' })
  // Honeypot, hidden from real users via CSS. Bots will fill it; the
  // server silently discards any submission where this isn't empty.
  const [website, setWebsite] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setError(null)
    setSubmitting(true)
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, website }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'We couldn’t deliver your message. Please try again.')
        return
      }
      setSent(true)
      trackLead('contact_form')
    } catch {
      setError('Network error, please check your connection and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)' }}>
      {/* Hero banner */}
      <div style={{
        position: 'relative', height: 280, overflow: 'hidden',
        display: 'flex', alignItems: 'flex-end',
      }}>
        <Image
          src={SITE_IMAGES.contact}
          alt={SITE_IMAGE_ALT.contact}
          fill sizes="100vw"
          style={{ objectFit: 'cover', objectPosition: SITE_IMAGE_POSITION.contact }}
        />
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(0deg, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.3) 50%, rgba(0,0,0,0.15) 100%)',
        }} />
        <div className="container" style={{ position: 'relative', zIndex: 1, paddingBottom: 32 }}>
          <p className="photo-eyebrow" style={{ marginBottom: 10 }}>
            Get in touch
          </p>
          <h1 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontSize: 'var(--fs-h2)', color: 'white',
            lineHeight: 1.1, letterSpacing: '-0.02em',
          }}>
            Contact Us
          </h1>
        </div>
      </div>

      <div className="container" style={{ maxWidth: 1000, paddingTop: 48, paddingBottom: 80 }}>
        <div style={{ display: 'flex', gap: 48, flexWrap: 'wrap' }}>
          {/* Left - Contact info */}
          <div style={{ flex: '1 1 300px' }}>
            <div style={{ marginBottom: 36 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/mapl-logo.svg" alt={BRAND} width={114} height={53} style={{ height: 53, width: 'auto', display: 'block', marginBottom: 16 }} />
              <p style={{
                fontSize: 15, color: 'var(--text-secondary)',
                fontFamily: 'var(--font-dm-sans)', lineHeight: 1.65,
                maxWidth: 340,
              }}>
                We are here to help you plan your {COUNTRY_SHORT} trip: the ride from the airport, the days out, and anything in between.
              </p>
            </div>

            {/* The two ways to reach a person, tappable, before the form. */}
            <div style={{ marginBottom: 36 }}>
              <div className="ask-first-bare"><AskFirst place="contact_page" heading="Prefer to just ask?" context={`my ${COUNTRY_SHORT} trip`} /></div>
            </div>

            {/* Social: every platform (owner, Dec 12 2026), the brand's own account once lib/region SOCIAL_LINKS names it,
                the platform's home page until then. */}
            {SOCIALS.length > 0 && (
            <div>
              <p style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)', marginBottom: 12 }}>
                Follow us
              </p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {SOCIALS.map((s) => (
                  <a
                    key={s.label}
                    href={s.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={s.own ? `${BRAND} on ${s.label}` : s.label}
                    title={s.label}
                    className="contact-social"
                    style={{
                      width: 44, height: 44, borderRadius: 'var(--r-md)',
                      background: 'var(--surface)', display: 'flex',
                      alignItems: 'center', justifyContent: 'center',
                      color: 'var(--text-secondary)', cursor: 'pointer',
                      transition: 'all 0.15s ease', textDecoration: 'none',
                    }}
                  >
                    <span style={{ width: 20, height: 20, display: 'block' }}>{s.icon}</span>
                  </a>
                ))}
              </div>
            </div>
            )}
          </div>

          {/* Right - Form */}
          <div style={{ flex: '1.2 1 360px' }}>
            {sent ? (
              <div style={{
                borderRadius: 'var(--r-xl)', border: '1px solid var(--border)',
                background: '#fff', padding: 48, textAlign: 'center',
              }}>
                <div style={{
                  width: 56, height: 56, borderRadius: '50%',
                  background: 'var(--emerald)', display: 'flex',
                  alignItems: 'center', justifyContent: 'center',
                  margin: '0 auto 20px', color: '#fff',
                }}>
                  <Check size={26} strokeWidth={2.5} />
                </div>
                <h2 style={{ fontFamily: 'var(--font-dm-sans)', fontWeight: 700, fontSize: 22, marginBottom: 8 }}>
                  Message Sent
                </h2>
                <p style={{ fontSize: 14, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6 }}>
                  Thank you for reaching out. We will get back to you within 24 hours.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} style={{
                borderRadius: 'var(--r-xl)', border: '1px solid var(--border)',
                background: '#fff', padding: 32,
              }}>
                <h2 style={{ fontFamily: 'var(--font-dm-sans)', fontWeight: 700, fontSize: 20, marginBottom: 6 }}>
                  Send us a message
                </h2>
                <p style={{ fontSize: 13, color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)', marginBottom: 24 }}>
                  Three fields. We reply to the address you give us.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {/* Side by side only when each field gets 200px. The fixed
                      1fr 1fr left the Email field 124px wide on a 360px phone,
                      cutting "you@email.com" to "you@email.c". */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
                    <div>
                      <label htmlFor="contact-name" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', display: 'block', marginBottom: 6 }}>Name</label>
                      <input id="contact-name" className="field-input" placeholder="Your name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                    </div>
                    <div>
                      <label htmlFor="contact-email" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', display: 'block', marginBottom: 6 }}>Email</label>
                      <input id="contact-email" className="field-input" type="email" placeholder="you@email.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="contact-message" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', display: 'block', marginBottom: 6 }}>Message</label>
                    <textarea id="contact-message" className="field-input" placeholder="Tell us about your trip plans, questions, or feedback..." rows={5} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} required />
                  </div>
                  {/* Honeypot, kept off-screen so real users never see it. */}
                  <input
                    type="text"
                    name="mapl_hp_field"
                    tabIndex={-1}
                    autoComplete="off"
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-form-type="other"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    // display:none, not off-screen: an off-screen field was autofilled with the visitor's email (Oct 26 2026)
                    hidden
                    style={{ display: 'none' }}
                    aria-hidden="true"
                  />
                  {error ? (
                    <p style={{ fontSize: 13, color: '#c00', fontFamily: 'var(--font-dm-sans)', margin: 0 }}>
                      {error}
                    </p>
                  ) : null}
                  <button
                    className="btn-primary"
                    type="submit"
                    disabled={submitting}
                    style={{ width: '100%', height: 48, fontSize: 14, marginTop: 4, gap: 8, opacity: submitting ? 0.7 : 1, cursor: submitting ? 'wait' : 'pointer' }}
                  >
                    <Send size={16} /> {submitting ? 'Sending…' : 'Send Message'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
