'use client'

import Image from 'next/image'
import { SITE_IMAGES, SITE_IMAGE_POSITION } from '@/lib/images'
import Footer from './Footer'

/** Each page's own photo and where it is held (lib/images); the legal pages share the calm view of the bay. */
const BANNERS: Record<string, keyof typeof SITE_IMAGES> = {
  careers: 'careers',
  press: 'press',
  safety: 'safety',
  accessibility: 'accessibility',
  privacy: 'legal',
  terms: 'legal',
}

export default function EditorialPage({
  slug,
  label,
  title,
  children,
}: {
  slug: string
  label: string
  title: string
  children: React.ReactNode
}) {
  return (
    <div style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)' }}>
      {/* Hero banner */}
      {/* 240px on a phone, up to 340 on a desktop (4.5 wide per tall at 1440, from 6.0), so a wide screen keeps more
          of the photo than a sliver. */}
      <div style={{
        position: 'relative', height: 'clamp(240px, 22vw, 340px)', overflow: 'hidden',
        display: 'flex', alignItems: 'flex-end',
      }}>
        {/* The banner is the page's largest paint, so it loads first; it is
            decorative (the h1 over it names the page), so it has no alt. */}
        <Image
          src={SITE_IMAGES[BANNERS[slug] ?? 'legal']}
          alt=""
          priority
          fill sizes="100vw"
          style={{ objectFit: 'cover', objectPosition: SITE_IMAGE_POSITION[BANNERS[slug] ?? 'legal'] ?? 'center 50%' }}
        />
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(0deg, rgba(0,0,0,0.7) 0%, rgba(0,0,0,0.25) 50%, rgba(0,0,0,0.1) 100%)',
        }} />
        <div className="container" style={{ position: 'relative', zIndex: 1, paddingBottom: 28, maxWidth: 900 }}>
          <p className="photo-eyebrow" style={{ marginBottom: 10 }}>
            {label}
          </p>
          <h1 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontSize: 'var(--fs-h2)', color: 'white',
            lineHeight: 1.1, letterSpacing: '-0.02em',
          }}>
            {title}
          </h1>
        </div>
      </div>

      {/* Content */}
      <div className="container" style={{
        maxWidth: 800, paddingTop: 48, paddingBottom: 80,
      }}>
        <div style={{
          fontFamily: 'var(--font-dm-sans)', fontSize: 15,
          color: 'var(--text-secondary)', lineHeight: 1.75,
        }}>
          {children}
        </div>
      </div>

      <Footer />
    </div>
  )
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 48 }}>
      <h2 style={{
        fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
        fontSize: 22, color: 'var(--text-primary)',
        marginBottom: 16, letterSpacing: '-0.01em',
      }}>
        {title}
      </h2>
      {children}
    </div>
  )
}

export function ValueCard({ title, desc }: { title: string; desc: string }) {
  return (
    <div style={{
      padding: '24px', borderRadius: 'var(--r-xl)',
      border: '1px solid var(--border)', background: 'var(--bg-warm)',
      marginBottom: 12,
    }}>
      <h3 style={{
        fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
        fontSize: 17, color: 'var(--text-primary)', marginBottom: 8,
      }}>
        {title}
      </h3>
      <p style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
        {desc}
      </p>
    </div>
  )
}
