import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Page not found',
  description: "We couldn't find that page. Head back home and discover The Bahamas.",
  robots: { index: false, follow: false },
}

export default function NotFound() {
  return (
    <div
      style={{
        minHeight: '80vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '80px 24px',
        background: 'var(--bg, #FFFEFB)',
      }}
    >
      <div style={{ maxWidth: 520, textAlign: 'center' }}>
        <p
          style={{
            fontSize: 12,
            fontWeight: 600,
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            color: 'var(--gold-text)',
            margin: 0,
            fontFamily: 'var(--font-dm-sans)',
          }}
        >
          404
        </p>
        <h1
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontWeight: 700,
            fontSize: 36,
            lineHeight: 1.15,
            margin: '12px 0 16px',
            color: 'var(--text-primary, #1a1a1a)',
          }}
        >
          We couldn&rsquo;t find that page.
        </h1>
        <p
          style={{
            fontSize: 16,
            lineHeight: 1.6,
            color: 'var(--text-secondary)',
            fontFamily: 'var(--font-dm-sans)',
            margin: '0 0 28px',
          }}
        >
          The link may be old or the page may have moved. Pick a tour and a day, or book the
          ride from the airport.
        </p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          {/* The two things the sentence above offers. Until Dec 17 2026 both went to tours ("Back to the tours" opened the home page) and none to the ride. */}
          <Link href="/explore" className="btn-primary" style={{ textDecoration: 'none' }}>
            See the tours
          </Link>
          <Link href="/transfers" className="btn-outline" style={{ textDecoration: 'none' }}>
            Book an airport transfer
          </Link>
        </div>
      </div>
    </div>
  )
}
