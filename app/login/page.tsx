'use client'

import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { getSafeRedirect } from '@/lib/safe-redirect'
import { GOOGLE_FAILED_MESSAGE, GOOGLE_OFF_MESSAGE } from '@/lib/google-sign-in'
import GoogleSignInButton from '@/components/GoogleSignInButton'
import { SITE_IMAGES } from '@/lib/images'
import Arrow from '@/components/ui/Arrow'
import { Eye, EyeOff } from 'lucide-react'
import { BRAND, COUNTRY, GOOGLE_SIGN_IN_CLIENT_ID } from '@/lib/region'

// One module-level client, don't recreate on every render.
const supabase = createClient()

export default function LoginPage() {
  return (
    <Suspense>
      <LoginContent />
    </Suspense>
  )
}

function LoginContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const redirect = getSafeRedirect(searchParams.get('redirect'))

  // ?mode=signup opens the sign-up form directly: a guest who booked without an
  // account is sent here from a private confirmation page (PrivateConfirmation).
  const [mode, setMode] = useState<'login' | 'signup'>(searchParams.get('mode') === 'signup' ? 'signup' : 'login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  // /auth/callback sends a failed link here as ?error=auth. It used to be
  // ignored, so a guest whose link had expired just saw the form again.
  const [error, setError] = useState(searchParams.get('error') === 'auth'
    ? 'That sign-in link did not work: it has expired, was already used, or was opened in a different browser. Please sign in again.'
    : '')
  const [message, setMessage] = useState('')

  async function handleEmailAuth(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    setMessage('')

    if (mode === 'signup') {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: name },
          emailRedirectTo: `${window.location.origin}/auth/callback?redirect=${encodeURIComponent(redirect)}`,
        },
      })
      if (error) {
        setError(error.message)
      } else if (data.session) {
        // Email confirmation is switched off for this project, so signUp
        // already returned a session and no mail was sent. Telling this
        // person to check an inbox that will never receive anything — while
        // they are, in fact, signed in — is how "I never got the email" gets
        // reported for a working account.
        router.push(redirect)
        router.refresh()
      } else if (data.user && data.user.identities?.length === 0) {
        // Supabase deliberately does not confirm whether an address is
        // already registered, and sends nothing in that case. Say the one
        // true thing that covers both outcomes.
        setMessage(
          'If that address is new, a confirmation link is on its way. If you already have an account, sign in instead.'
        )
      } else {
        setMessage('Check your email for a confirmation link.')
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })
      if (error) {
        setError(error.message)
      } else {
        router.push(redirect)
        router.refresh()
      }
    }

    setLoading(false)
  }

  async function handleForgotPassword() {
    if (!email) return
    setError('')
    setMessage('')
    // Back through /auth/callback, which signs the guest in for this one
    // purpose and sends them to /login/reset to type the new password. The
    // link used to return to this page, which has nowhere to type one.
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?type=recovery`,
    })
    if (error) {
      setError(error.message)
    } else {
      setMessage('Check your email for a reset link. Open it in this browser to choose a new password.')
    }
  }

  return (
    <div className="login-shell">
      {/* Back to home, icon-only on mobile so it never covers the logo */}
      <Link
        href="/"
        aria-label="Back to home"
        className="login-back-btn"
        style={{
          position: 'absolute', top: 'max(16px, env(safe-area-inset-top))', left: 16,
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          minHeight: 44, padding: '0 20px 0 16px',
          fontSize: 14, fontWeight: 600, color: 'var(--text-primary)',
          fontFamily: 'var(--font-dm-sans)',
          textDecoration: 'none',
          borderRadius: 9999,
          background: 'var(--card-bg)',
          border: '1px solid var(--border-strong)',
          boxShadow: 'var(--shadow-sm)',
          transition: 'background 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease',
          zIndex: 3,
        }}
      >
        <Arrow dir="left" place="before" className="ui-arrow--flush" />
        <span className="login-back-label">Back to Home</span>
      </Link>

      {/* Left atmosphere panel, decorative, desktop only */}
      <aside className="login-aside" aria-hidden="true">
        <div className="login-aside-overlay" />
        <div className="login-aside-text">
          {/* On its own dark chip, as every label over a photo is. */}
          <span className="photo-eyebrow">{BRAND}</span>
          <h2 style={{
            fontFamily: 'var(--font-dm-sans)', fontStyle: 'italic', fontWeight: 500,
            fontSize: 'clamp(2rem, 2.8vw, 3.1rem)', lineHeight: 1.05, color: '#fff',
            marginTop: 18, maxWidth: 440, letterSpacing: '-0.01em',
            textShadow: '0 2px 24px rgba(0,0,0,0.45)',
          }}>
            Discover {COUNTRY}<br />beyond the resort.
          </h2>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 14, lineHeight: 1.6,
            color: 'rgba(255,255,255,0.82)', marginTop: 16, maxWidth: 380,
            textShadow: '0 1px 12px rgba(0,0,0,0.4)',
          }}>
            Sign in to build your itinerary, save the experiences you love, and pick up where you left off.
          </p>
        </div>
      </aside>

      {/* Mobile first. The split used to be the only layout, so on a phone
          and on a portrait tablet the decorative photo kept 52% of the width
          and the form got the rest: "Continue with Google" wrapped onto three
          lines, the email field showed "you@ex", and the Sign in button split
          its own label. The photo carries no information (it is aria-hidden),
          so below 1024px it goes and the form gets the whole screen. */}
      <style jsx>{`
        .login-shell {
          min-height: 100vh;
          min-height: 100dvh;
          position: relative;
          display: grid;
          grid-template-columns: minmax(0, 1fr);
        }
        .login-aside {
          display: none;
          position: relative;
          overflow: hidden;
          background-image: url('${SITE_IMAGES.login}');
          background-size: cover;
          background-position: center;
          align-items: flex-end;
        }
        @media (min-width: 1024px) {
          .login-shell {
            grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
          }
          .login-aside {
            display: flex;
          }
        }
        .login-aside-overlay {
          position: absolute; inset: 0;
          background: linear-gradient(160deg, rgba(8,8,6,0.35) 0%, rgba(8,8,6,0.55) 55%, rgba(8,8,6,0.82) 100%);
        }
        .login-aside-text {
          position: relative; z-index: 1;
          padding: clamp(40px, 5vw, 72px);
        }
        /* Top padding clears the 44px back button (absolute, top 16px) so it
           can never sit on the logo once the photo panel is gone; 20px sides
           keep the 16px minimum gutter with room to spare. */
        .login-formcol {
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 76px 20px 40px;
          background: var(--bg-warm);
          min-height: 100vh;
          min-height: 100dvh;
        }
        @media (min-width: 1024px) {
          .login-formcol {
            padding: 24px;
          }
        }
        /* The card's inline 32px padding left 248px of content on a 360px
           phone. Inline styles outrank classes, hence !important. */
        @media (max-width: 480px) {
          .login-card {
            padding: 24px 20px !important;
          }
        }
      `}</style>

      <div className="login-formcol">
      <div style={{
        width: '100%',
        maxWidth: 420,
      }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 36 }}>
          <Link href="/" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 10, minHeight: 44 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/mapl-logo.svg"
              alt={BRAND}
              width={95}
              height={44}
              style={{ height: 44, width: 'auto', display: 'block' }}
            />
          </Link>
          <h1 style={{
            fontFamily: 'var(--font-dm-sans)',
            fontSize: 'clamp(1.75rem, 2.4vw, 2.25rem)',
            fontWeight: 700,
            color: 'var(--text-primary)',
            letterSpacing: '-0.02em',
            marginTop: 16,
          }}>
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h1>
        </div>

        {/* Card */}
        <div className="surface-card animate-fade-up login-card" style={{
          padding: 32,
          borderRadius: 'var(--r-xl)',
          border: '1px solid var(--border)',
          background: 'var(--card-bg)',
        }}>
          {/* Google is the only social sign-in, with its own button (components/GoogleSignInButton): its window names this
              site, never Supabase's address, and while Google is off the page says so. Left out, with its divider,
              while the site has no Google client of its own. */}
          {GOOGLE_SIGN_IN_CLIENT_ID && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
                <GoogleSignInButton
                  returnPath={redirect}
                  onProblem={(p) => { setMessage(''); setError(p === 'off' ? GOOGLE_OFF_MESSAGE : GOOGLE_FAILED_MESSAGE) }}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
                <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
                <span style={{ fontSize: 12, color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)' }}>or</span>
                <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
              </div>
            </>
          )}

          {/* Email form */}
          <form onSubmit={handleEmailAuth} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {mode === 'signup' && (
              <div>
                <label style={{
                  display: 'block',
                  fontSize: 13,
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  fontFamily: 'var(--font-dm-sans)',
                  marginBottom: 6,
                }} htmlFor="login-name">
                  Full name
                </label>
                {/* Matches the email and password fields exactly. It was 44px
                    tall, 15px text (iOS zooms below 16px) and a fainter border,
                    so the sign-up form had one field that looked different. */}
                <input
                  id="login-name"
                  type="text"
                  name="name"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your full name"
                  required
                  className="login-field"
                  style={{
                    width: '100%',
                    height: 46,
                    borderRadius: 'var(--r-md)',
                    border: '1px solid rgba(23,22,20,0.5)',
                    padding: '0 14px',
                    fontSize: 16,
                    fontFamily: 'var(--font-dm-sans)',
                    color: 'var(--text-primary)',
                    background: '#F1EFEA',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            )}

            <div>
              <label style={{
                display: 'block',
                fontSize: 13,
                fontWeight: 500,
                color: 'var(--text-secondary)',
                fontFamily: 'var(--font-dm-sans)',
                marginBottom: 6,
              }} htmlFor="login-email">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                name="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'login-error' : undefined}
                className="login-field"
                style={{
                  width: '100%',
                  height: 46,
                  borderRadius: 'var(--r-md)',
                  border: '1px solid rgba(23,22,20,0.5)', // 0.4 measured 2.87:1 vs the card; WCAG 1.4.11 needs 3:1
                  padding: '0 14px',
                  fontSize: 16,
                  fontFamily: 'var(--font-dm-sans)',
                  color: 'var(--text-primary)',
                  background: '#F1EFEA',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div>
              <label style={{
                display: 'block',
                fontSize: 13,
                fontWeight: 500,
                color: 'var(--text-secondary)',
                fontFamily: 'var(--font-dm-sans)',
                marginBottom: 6,
              }} htmlFor="login-password">
                Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'signup' ? 'At least 6 characters' : ''}
                  required
                  minLength={6}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'login-error' : undefined}
                  className="login-field"
                  style={{
                    width: '100%',
                    height: 46,
                    borderRadius: 'var(--r-md)',
                    border: '1px solid rgba(23,22,20,0.5)', // 0.4 measured 2.87:1 vs the card; WCAG 1.4.11 needs 3:1
                    padding: '0 46px 0 14px',
                    fontSize: 16,
                    fontFamily: 'var(--font-dm-sans)',
                    color: 'var(--text-primary)',
                    background: '#F1EFEA',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute', right: 1, top: 1, bottom: 1, width: 44,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'none', border: 'none', cursor: 'pointer',
                    color: 'var(--text-secondary)', fontSize: 15,
                    borderRadius: 'var(--r-md)',
                  }}
                >
                  {showPassword ? <EyeOff size={18} strokeWidth={2} aria-hidden /> : <Eye size={18} strokeWidth={2} aria-hidden />}
                </button>
              </div>
            </div>

            {mode === 'login' && (
              <button
                type="button"
                onClick={handleForgotPassword}
                disabled={!email}
                style={{
                  alignSelf: 'flex-end',
                  marginTop: -6,
                  background: 'none',
                  border: 'none',
                  padding: '0 4px',
                  minHeight: 44,
                  display: 'inline-flex',
                  alignItems: 'center',
                  fontSize: 13,
                  fontWeight: 600,
                  fontFamily: 'var(--font-dm-sans)',
                  color: email ? 'var(--gold-text)' : 'var(--text-tertiary)',
                  cursor: email ? 'pointer' : 'not-allowed',
                }}
              >
                Forgot password?
              </button>
            )}

            {error && (
              <p id="login-error" role="alert" style={{
                fontSize: 14,
                color: '#B91C1C',
                fontFamily: 'var(--font-dm-sans)',
                padding: '10px 12px',
                background: 'rgba(185,28,28,0.07)',
                borderRadius: 'var(--r-sm)',
              }}>
                {error}
              </p>
            )}

            {message && (
              <p style={{
                fontSize: 13,
                color: 'var(--emerald)',
                fontFamily: 'var(--font-dm-sans)',
                padding: '8px 12px',
                background: 'var(--emerald-dim)',
                borderRadius: 'var(--r-sm)',
              }}>
                {message}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-primary"
              style={{
                width: '100%',
                height: 46,
                fontSize: 14,
                fontWeight: 600,
                marginTop: 4,
                opacity: loading ? 0.7 : 1,
              }}
            >
              {loading
                ? 'Loading...'
                : mode === 'login'
                  ? 'Sign in'
                  : 'Create account'}
            </button>
          </form>
        </div>

        {/* Toggle mode */}
        <p style={{
          textAlign: 'center',
          fontSize: 13,
          color: 'var(--text-tertiary)',
          fontFamily: 'var(--font-dm-sans)',
          marginTop: 20,
        }}>
          {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
          <button
            onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); setMessage('') }}
            // A real control, not an inline link: it swaps the whole form, so
            // it gets the same 44px floor as every other button on the page
            // (the text alone measured about 18px tall).
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minHeight: 44,
              padding: '0 6px',
              background: 'none',
              border: 'none',
              color: 'var(--gold-text)',
              fontWeight: 600,
              cursor: 'pointer',
              fontFamily: 'var(--font-dm-sans)',
              fontSize: 13,
            }}
          >
            {mode === 'login' ? 'Sign up' : 'Sign in'}
          </button>
        </p>
      </div>
      </div>
    </div>
  )
}
