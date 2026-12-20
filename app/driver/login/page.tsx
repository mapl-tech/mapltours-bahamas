'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { GOOGLE_FAILED_MESSAGE, GOOGLE_OFF_MESSAGE } from '@/lib/google-sign-in'
import { BRAND, CONTACT_EMAIL, GOOGLE_SIGN_IN_CLIENT_ID } from '@/lib/region'
import GoogleSignInButton from '@/components/GoogleSignInButton'
import EmailSignInLink from '@/components/EmailSignInLink'
import { SITE_IMAGES } from '@/lib/images'

/**
 * Driver sign-in, styled to the driver portal over a photo of ours: Google
 * once the site has a client of its own (lib/region GOOGLE_SIGN_IN_CLIENT_ID),
 * and email. The portal itself checks the address on the server
 * (lib/driver-access), so this page is purely the front door: an account that
 * is not approved comes back here with a clear message.
 */

const dm = 'var(--font-dm-sans)'
const ink = '#171614'
const soft = '#57534C'
const ground = '#02242C' // the dark band (--bg-dark), under the photo and tinted over it
const goldWarm = '#5FD3E0' // the light accent on the dark band: 9.2:1

export default function DriverLoginPage() {
  return (
    <Suspense>
      <DriverLoginContent />
    </Suspense>
  )
}

function DriverLoginContent() {
  const searchParams = useSearchParams()
  const error = searchParams.get('error')
  const notAllowed = error === 'not_allowed'
  // A Google sign-in that could not finish (Google off in Supabase, lib/google-sign-in), else from
  // lib/driver-access: a retired driver, or an access check that could not be made.
  const [started, setStarted] = useState<null | 'off' | 'failed'>(null)
  const message = started === 'off'
    ? GOOGLE_OFF_MESSAGE
    : started === 'failed'
      ? GOOGLE_FAILED_MESSAGE
      : error === 'retired'
        ? `Your driver access has been turned off. If that is a mistake, ask your fleet manager or write to ${CONTACT_EMAIL}.`
        : error === 'unavailable'
          ? 'The portal could not check your access just now. Wait a minute, then sign in again.'
          : null

  return (
    <div className="drv-login" style={{ minHeight: '100vh', fontFamily: dm, display: 'flex', flexDirection: 'column' }}>
      {/* Brand lockup, top left */}
      <header style={{ position: 'relative', zIndex: 2, padding: 'max(18px, env(safe-area-inset-top)) clamp(16px, 2.5vw, 28px) 0' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="logo-on-dark" src="/mapl-logo-dark.svg" alt={BRAND} style={{ height: 48, width: 'auto', display: 'block', margin: '-8px 0' }} />
          <span style={{
            fontSize: 12, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: goldWarm,
            padding: '5px 12px', borderRadius: 9999, border: '1px solid rgba(95, 211, 224, 0.45)', whiteSpace: 'nowrap',
          }}>
            Driver portal
          </span>
        </span>
      </header>

      {/* Centered card */}
      <div style={{ position: 'relative', zIndex: 2, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '32px 20px 48px' }}>
        <div style={{ width: '100%', maxWidth: 430 }}>
          <div className="animate-fade-up" style={{
            background: '#fff', borderRadius: 20, padding: 'clamp(26px, 5vw, 34px)',
            borderTop: `3px solid ${goldWarm}`,
            boxShadow: '0 18px 60px rgba(0,0,0,0.42), 0 2px 10px rgba(0,0,0,0.25)',
          }}>
            <h1 style={{ fontWeight: 800, fontSize: 'clamp(24px, 5vw, 27px)', letterSpacing: '-0.02em', color: ink, margin: 0 }}>
              Good to see you, driver
            </h1>
            <p style={{ fontSize: 14, color: soft, margin: '8px 0 0', lineHeight: 1.55 }}>
              Your trips, guests, flight tracking and pay, all in one place.
            </p>

            {message && (
              <p role="alert" style={{
                fontSize: 13, lineHeight: 1.5, margin: '18px 0 0', padding: '11px 14px', borderRadius: 10,
                background: '#FCEDEA', border: '1px solid rgba(176,28,12,0.25)', color: '#B01C0C',
              }}>
                {message}
              </p>
            )}

            {notAllowed && (
              <p role="alert" style={{
                fontSize: 13, lineHeight: 1.5, margin: '18px 0 0', padding: '11px 14px', borderRadius: 10,
                background: '#FCEDEA', border: '1px solid rgba(176,28,12,0.25)', color: '#B01C0C',
              }}>
                That account is not approved for the driver portal. Sign in with the address {BRAND} approved, or write to {CONTACT_EMAIL}.
              </p>
            )}

            {/* An approved address signs in through the site's own sign-in, which comes back here (lib/safe-redirect
                allows /driver; lib/driver-access reads the confirmed address, not how). */}
            {GOOGLE_SIGN_IN_CLIENT_ID ? (
              <>
                {/* Google's own button (components/GoogleSignInButton): its window names this site. */}
                <div style={{ marginTop: 22 }}>
                  <GoogleSignInButton returnPath="/driver" onProblem={setStarted} />
                </div>
                <p style={{ fontSize: 13, color: '#6E6A62', lineHeight: 1.5, margin: '12px 0 0', textAlign: 'center' }}>
                  Not a Google account? <EmailSignInLink returnPath="/driver" style={{ color: ink, fontWeight: 600 }}>Sign in with email</EmailSignInLink>.
                </p>
              </>
            ) : (
              <>
                <EmailSignInLink returnPath="/driver" className="btn-primary" style={{ width: '100%', height: 52, marginTop: 22, fontSize: 15, fontWeight: 600, textDecoration: 'none' }}>
                  Sign in with email
                </EmailSignInLink>
                <p style={{ fontSize: 13, color: '#6E6A62', lineHeight: 1.5, margin: '12px 0 0', textAlign: 'center' }}>
                  First time here? <EmailSignInLink returnPath="/driver" mode="signup" style={{ color: ink, fontWeight: 600 }}>Create your account</EmailSignInLink> with the address we have for you.
                </p>
              </>
            )}

            <div aria-hidden="true" style={{ height: 1, margin: '22px 0 14px', background: 'linear-gradient(90deg, transparent, #E7E1D6 50%, transparent)' }} />
            <p style={{ fontSize: 12, color: '#6E6A62', lineHeight: 1.55, margin: 0, textAlign: 'center' }}>
              Access is limited to approved {BRAND} drivers.
            </p>
          </div>

          <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.75)', textAlign: 'center', margin: '20px 0 0', lineHeight: 1.5, textShadow: '0 1px 8px rgba(0,0,0,0.5)' }}>
            {BRAND} · {CONTACT_EMAIL}
          </p>
        </div>
      </div>

      <style jsx>{`
        .drv-login {
          position: relative;
          background-image: url('${SITE_IMAGES.driverLogin}');
          background-size: cover;
          background-position: center;
          background-color: ${ground};
        }
        .drv-login::before {
          content: '';
          position: absolute;
          inset: 0;
          z-index: 1;
          background: linear-gradient(168deg, rgba(2,36,44,0.86) 0%, rgba(2,36,44,0.7) 48%, rgba(2,36,44,0.9) 100%);
        }
        .drv-login::after {
          content: '';
          position: absolute;
          top: 0; left: 0; right: 0;
          height: 3px;
          z-index: 3;
          background: linear-gradient(90deg, transparent, ${goldWarm} 35%, ${goldWarm} 65%, transparent);
        }
      `}</style>
    </div>
  )
}
