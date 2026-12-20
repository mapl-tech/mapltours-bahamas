import { describe, test, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ADMIN_HOME, adminEntryHref, adminNext } from '../../lib/admin-entry'
import { getSafeRedirect } from '../../lib/safe-redirect'

// /admin is the admin section's sign-in: every admin page sends a visitor who
// is signed out, or not an admin, there with the page as `next`.

describe('the page an admin is sent on to', () => {
  test('an admin page is kept, a dispatch booking included', () => {
    expect(adminNext('/admin/bookings')).toBe('/admin/bookings')
    expect(adminNext('/admin/tour-rates')).toBe('/admin/tour-rates')
    expect(adminNext('/admin/dispatch/1f0c3c9e-8a2b-4c1d-9e5f-0a1b2c3d4e5f')).toBe('/admin/dispatch/1f0c3c9e-8a2b-4c1d-9e5f-0a1b2c3d4e5f')
  })

  test('anything else is the bookings, never somewhere off the section', () => {
    for (const raw of [
      undefined, null, 42, ['/admin/cashflow'], '', '/', '/admin', '/admin/', '/profile', 'admin/bookings',
      '//evil.com', 'https://evil.com/admin/x', '/admin/../profile', '/admin/./x', '/admin//x', '/admin/x/',
      '/admin/x?next=//evil.com', '/admin/x#y', '/admin/%2e%2e', '/admin/x%2Fy', '/admin\\x', '/admin/x y',
      `/admin/${'a'.repeat(300)}`,
    ]) {
      expect(adminNext(raw), String(raw)).toBe(ADMIN_HOME)
    }
  })

  test('the sign-in address names the page, and is plain /admin for the home page', () => {
    expect(adminEntryHref('/admin/bookings')).toBe('/admin')
    expect(adminEntryHref('/admin/cashflow')).toBe('/admin?next=%2Fadmin%2Fcashflow')
    expect(adminEntryHref('/admin/dispatch/abc-123')).toBe('/admin?next=%2Fadmin%2Fdispatch%2Fabc-123')
    // A dispatch id that is not an id's shape never reaches the address.
    expect(adminEntryHref('/admin/dispatch/x?y=//evil.com')).toBe('/admin')
  })

  test('every page it sends on to survives the sign-in callback, and /admin itself is allowed', () => {
    for (const page of ['/admin/bookings', '/admin/cashflow', '/admin/driver', '/admin/dispatch/1f0c3c9e-8a2b-4c1d-9e5f-0a1b2c3d4e5f']) {
      expect(getSafeRedirect(adminNext(page))).toBe(page)
    }
    expect(getSafeRedirect('/admin')).toBe('/admin')
  })
})

describe('the admin pages', () => {
  const pages: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) { if (!name.startsWith('zz-')) walk(p) } else if (name === 'page.tsx') pages.push(p)
    }
  }
  walk(join(__dirname, '../../app/admin'))

  test('no admin page sends anyone to the guest sign-in any more', () => {
    expect(pages.length).toBeGreaterThan(10)
    for (const p of pages) {
      const src = readFileSync(p, 'utf8')
      expect(src, p).not.toMatch(/\/login\?redirect=\/admin/)
    }
  })

  test('each signed-out branch goes to /admin by adminEntryHref', () => {
    for (const p of pages) {
      if (p.endsWith(join('app', 'admin', 'page.tsx'))) continue
      expect(readFileSync(p, 'utf8'), p).toMatch(/adminEntryHref\(/)
    }
  })
})
