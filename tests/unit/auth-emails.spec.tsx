import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AUTH_EMAILS, AUTH_HEAD_STYLES, FALLBACK_LINE, LINK_LIFETIME_HOURS, renderAuthEmails, type AuthEmailKind } from '@/emails/AuthEmail'

// The emails Supabase Auth sends are uploaded from supabase/templates (scripts/setup-supabase.mjs), so
// the files there must be the component's current render. Rebuild and upload: npx tsx scripts/build-auth-emails.mts,
// then node scripts/setup-supabase.mjs. This also fails each January, when the footer's year moves on.
const DIR = path.resolve(process.cwd(), 'supabase/templates')
const KINDS = Object.keys(AUTH_EMAILS) as AuthEmailKind[]

describe('Supabase Auth emails', () => {
  it('the files Supabase is given are the current render', async () => {
    const fresh = await renderAuthEmails()
    for (const kind of KINDS) expect(fs.readFileSync(path.join(DIR, `${kind}.html`), 'utf8'), kind).toBe(fresh[kind].html)
    const subjects = JSON.parse(fs.readFileSync(path.join(DIR, 'subjects.json'), 'utf8'))
    expect(subjects).toEqual(Object.fromEntries(KINDS.map((k) => [k, AUTH_EMAILS[k].subject])))
    // The upload holds Supabase's link lifetime to what the emails say.
    expect(JSON.parse(fs.readFileSync(path.join(DIR, 'meta.json'), 'utf8'))).toEqual({ linkLifetimeSeconds: LINK_LIFETIME_HOURS * 3600 })
  })

  it('says what the site does: the same browser (PKCE), once, and the lifetime the upload checks', async () => {
    const fresh = await renderAuthEmails()
    for (const kind of KINDS) {
      expect(AUTH_EMAILS[kind].helper, kind).toMatch(/browser/)
      expect(AUTH_EMAILS[kind].helper, kind).toContain(`It works once, within ${LINK_LIFETIME_HOURS} hour`)
      expect(fresh[kind].html, kind).toContain(AUTH_EMAILS[kind].helper)
      expect(fresh[kind].html, kind).toContain('our sign-in service, to mapltoursbahamas.com')
    }
    expect(FALLBACK_LINE).toContain('Supabase, our sign-in service')
  })

  it('the button is a real control: 16px text, 48px tall, hover and keyboard focus in the head', async () => {
    const fresh = await renderAuthEmails()
    for (const kind of KINDS) {
      const html = fresh[kind].html
      expect(html, kind).toMatch(/class="mapl-cta-block mapl-auth-cta"/)
      expect(html, kind).toMatch(/font-size:16px/)
      expect(html, kind).toContain('.mapl-auth-cta:focus-visible')
      expect(html, kind).toContain('.mapl-auth-link:focus-visible')
    }
    expect(AUTH_HEAD_STYLES).toContain(':hover')
  })

  it('under the pointer the button stays gold and its words stay dark (Dec 22 2026: a near-black hover hid them)', () => {
    const rule = /\.mapl-auth-cta:hover\s*\{[^}]*\}/.exec(AUTH_HEAD_STYLES)![0]
    const bg = /background-color:\s*(#[0-9a-f]{6})/i.exec(rule)![1]
    const ink = /(?:^|[\s;{])color:\s*(#[0-9a-f]{6})/i.exec(rule)![1]
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const [hi, lo] = [lum(bg), lum(ink)].sort((a, b) => b - a)
    // The site's own --cta-hover and --cta-ink (app/globals.css), 8.6:1.
    expect([bg.toUpperCase(), ink.toUpperCase()]).toEqual(['#F5B400', '#10262B'])
    expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(4.5)
  })

  it('holds no NUL character: Supabase stores templates in Postgres, which refuses it', async () => {
    const fresh = await renderAuthEmails()
    for (const kind of KINDS) expect(fresh[kind].html.includes('\u0000'), kind).toBe(false)
  })

  it('the button and the fallback both carry the link Supabase fills in, and the address is named', async () => {
    const fresh = await renderAuthEmails()
    for (const kind of KINDS) {
      const html = fresh[kind].html
      expect(html.match(/href="\{\{ \.ConfirmationURL \}\}"/g)?.length, kind).toBe(2)
      expect(html, kind).toContain('{{ .Email }}')
      // Never another Go field: Supabase rejects a template that names one it does not have.
      expect(Array.from(html.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g), (m) => m[1]).every((f) => f === '.ConfirmationURL' || f === '.Email'), kind).toBe(true)
    }
  })

  it('points at the live site and its inbox, whatever the machine rendering it has in its environment', async () => {
    const saved = process.env.NEXT_PUBLIC_SITE_URL
    process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3000'
    try {
      const fresh = await renderAuthEmails()
      for (const kind of KINDS) {
        expect(fresh[kind].html, kind).toContain('https://mapltoursbahamas.com/mapl-logo-email-plate.png')
        expect(fresh[kind].html, kind).toContain('mailto:contact@mapltoursbahamas.com')
        expect(fresh[kind].html, kind).not.toContain('localhost')
      }
      expect(process.env.NEXT_PUBLIC_SITE_URL).toBe('http://localhost:3000')
    } finally {
      if (saved === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
      else process.env.NEXT_PUBLIC_SITE_URL = saved
    }
  })

  it('words follow the house rules: the brand in full, no sister site, no em dash, no typed arrow', async () => {
    const fresh = await renderAuthEmails()
    for (const kind of KINDS) {
      const c = AUTH_EMAILS[kind]
      expect(c.subject, kind).toContain('MAPL Tours Bahamas')
      for (const text of [fresh[kind].html, ...Object.values(c)]) {
        expect(text, kind).not.toMatch(/jamaica|dominican|mapltoursdr|puerto plata|—|→/i)
        expect(text.replace(/MAPL Tours Bahamas/g, ''), kind).not.toMatch(/MAPL Tours/)
      }
      // Nothing of a sister site's colours either: its red bar, its navy labels and links.
      expect(fresh[kind].html, kind).not.toMatch(/#CE1126|#002D62|#0A44A6|#B7873A/i)
      expect(fresh[kind].html, kind).toMatch(/#FFC72C/i)
    }
  })
})
