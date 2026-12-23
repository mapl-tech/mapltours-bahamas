import { afterEach, describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { SOCIALS } from '@/components/Socials'
import Footer from '@/components/Footer'
import { BRAND, GOOGLE_BUSINESS_PROFILE, SOCIAL_HANDLE, SOCIAL_LINKS, SOCIAL_PLATFORM_HOMES, TRIPADVISOR_LISTING, brandProfiles } from '@/lib/region'
import { organizationJsonLd } from '@/lib/organization-ld'

/**
 * The footer's and the contact page's social icons (components/Socials). Every platform shows; an icon opens the
 * brand's own account once lib/region SOCIAL_LINKS names it, and the platform's home page until then, when its name is
 * the platform's alone. Instagram, the Facebook Page and YouTube are open (Dec 22 2026); TikTok is not yet, so what opening
 * an account does to the site is held with TikTok below.
 *
 * An account is only ever this brand's: a link to a sister site's, or to a handle nobody holds, sends a guest to the
 * wrong business or to a stranger.
 */

const PLATFORMS = Object.keys(SOCIAL_PLATFORM_HOMES) as (keyof typeof SOCIAL_PLATFORM_HOMES)[]
/** Every account and listing of a sister site, by a part of its address that can only be theirs. */
const A_SISTERS = /jamaica|dominican|mapltoursdr|\/@?mapltours\/?$|61597721995058|d34605425|d34874844|10342248785070399703/i

/** The footer's links by name, as a guest's browser reads them. */
const links = (html: string) =>
  Object.fromEntries(Array.from(html.matchAll(/<a ([^>]*)>/g), ([, attrs]) => [/aria-label="([^"]*)"/.exec(attrs)?.[1], attrs]).filter(([name]) => name))

afterEach(() => { vi.doUnmock('@/lib/region'); vi.resetModules() })

/** The site as it would be with these accounts and listings open. */
async function withOpen(open: { socials?: Partial<Record<(typeof PLATFORMS)[number], string>>; tripadvisor?: string }) {
  vi.resetModules()
  vi.doMock('@/lib/region', async (orig) => {
    const region = await orig<typeof import('@/lib/region')>()
    Object.assign(region.SOCIAL_LINKS, open.socials)
    return { ...region, ...(open.tripadvisor ? { TRIPADVISOR_LISTING: open.tripadvisor } : {}) }
  })
  const { default: OpenFooter } = await import('@/components/Footer')
  return {
    region: await import('@/lib/region'),
    socials: (await import('@/components/Socials')).SOCIALS,
    footer: renderToStaticMarkup(<OpenFooter />),
    ld: (await import('@/lib/organization-ld')).organizationJsonLd('A test.'),
  }
}

describe('today: Instagram, the Facebook Page and YouTube open, TikTok not yet', () => {
  const OPEN = ['Instagram', 'Facebook', 'YouTube']

  test("each open account's icon opens it, named as the brand's; TikTok's opens TikTok's home page, named by the platform alone", () => {
    expect(SOCIALS.map((s) => s.label)).toEqual(['Instagram', 'TikTok', 'Facebook', 'YouTube'])
    const drawn = links(renderToStaticMarkup(<Footer />))
    for (const s of SOCIALS) {
      const key = s.label.toLowerCase() as keyof typeof SOCIAL_LINKS
      if (OPEN.includes(s.label)) {
        expect(SOCIAL_LINKS[key], key).toBeTruthy()
        expect(s).toMatchObject({ href: SOCIAL_LINKS[key], own: true })
        expect(drawn[`${BRAND} on ${s.label}`], s.label).toContain(`href="${SOCIAL_LINKS[key]}"`)
        expect(drawn[s.label], s.label).toBeUndefined()
      } else {
        expect(SOCIAL_LINKS[key], key).toBeNull()
        expect(s).toMatchObject({ href: SOCIAL_PLATFORM_HOMES[key], own: false })
        expect(drawn[s.label], s.label).toContain(`href="${SOCIAL_PLATFORM_HOMES[key]}"`)
        expect(drawn[`${BRAND} on ${s.label}`]).toBeUndefined()
      }
    }
  })

  test("the structured data claims the three accounts, and a platform's home page never", () => {
    const urls = [SOCIAL_LINKS.instagram, SOCIAL_LINKS.facebook, SOCIAL_LINKS.youtube]
    expect(brandProfiles()).toEqual([{ name: 'Instagram', url: urls[0] }, { name: 'Facebook', url: urls[1] }, { name: 'YouTube', url: urls[2] }])
    const sameAs = organizationJsonLd('A test.').sameAs
    expect(sameAs).toEqual(urls)
    for (const home of Object.values(SOCIAL_PLATFORM_HOMES)) expect(sameAs).not.toContain(home)
  })

  test('the footer has no "Find us on" row, because there is no listing to find', () => {
    expect(TRIPADVISOR_LISTING).toBeNull()
    expect(GOOGLE_BUSINESS_PROFILE).toBeNull()
    expect(readFileSync('components/Footer.tsx', 'utf8')).toContain('{TRIPADVISOR_LISTING && (')
    expect(renderToStaticMarkup(<Footer />)).not.toMatch(/Find us on|Tripadvisor/)
  })
})

describe('once an account is open', () => {
  const INSTAGRAM = `https://www.instagram.com/${SOCIAL_HANDLE}/`
  const TIKTOK = `https://www.tiktok.com/@${SOCIAL_HANDLE}`

  test('its icon opens it and is named as the brand\'s, the others stay as they are, and the structured data claims it', async () => {
    const { socials, footer, region, ld } = await withOpen({ socials: { tiktok: TIKTOK } })
    const byLabel = Object.fromEntries(socials.map((s) => [s.label, s]))
    expect(byLabel.TikTok).toMatchObject({ href: TIKTOK, own: true })
    expect(byLabel.Instagram).toMatchObject({ href: SOCIAL_LINKS.instagram, own: true })
    const drawn = links(footer)
    expect(drawn[`${BRAND} on TikTok`]).toContain(`href="${TIKTOK}"`)
    expect(drawn.TikTok).toBeUndefined()
    expect(drawn[`${BRAND} on Instagram`]).toContain(`href="${SOCIAL_LINKS.instagram}"`)
    expect(region.brandProfiles().map((p) => p.name)).toEqual(['Instagram', 'TikTok', 'Facebook', 'YouTube'])
    expect(ld.sameAs).toContain(TIKTOK)
  })

  test('every account linked is the brand\'s handle on that platform, or its Facebook Page by id; never a sister site\'s', () => {
    expect(SOCIAL_HANDLE).toBe('mapltoursbahamas')
    for (const platform of PLATFORMS) {
      const url = SOCIAL_LINKS[platform]
      if (!url) continue
      expect(url.startsWith(SOCIAL_PLATFORM_HOMES[platform]), url).toBe(true)
      expect(url).not.toMatch(A_SISTERS)
      // A Page with no username yet is its name and its id: /people/MAPL-Tours-Bahamas/<id>/
      const path = new URL(url).pathname.replace(/^\/@?|\/$/g, '')
      if (platform === 'facebook' && path.startsWith('people/')) expect(path).toMatch(/^people\/MAPL-Tours-Bahamas\/\d+$/)
      else expect(path).toBe(SOCIAL_HANDLE)
    }
    for (const theirs of ['https://www.instagram.com/mapltoursdr/', 'https://www.instagram.com/mapltours/', 'https://www.facebook.com/people/MAPL-Tours-Dominican-Republic/61597721995058/']) expect(theirs).toMatch(A_SISTERS)
    expect(INSTAGRAM).not.toMatch(A_SISTERS)
  })

  test('a Tripadvisor listing brings the "Find us on" row: a plain link in the brand\'s name, with no rating', async () => {
    const listing = 'https://www.tripadvisor.com/Attraction_Review-g147416-d1-Reviews-MAPL_Tours_Bahamas-Nassau.html'
    const { footer, region } = await withOpen({ tripadvisor: listing })
    expect(links(footer)[`${BRAND} on Tripadvisor`]).toContain(`href="${listing}"`)
    // The row's words are its label and the site's name: no stars and no score of any kind.
    const row = /<div class="footer-trust"[\s\S]*?<\/a><\/div>/.exec(footer)![0]
    expect(row.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).toBe('Find us on Tripadvisor')
    expect(region.TRIPADVISOR_LISTING).toBe(listing)
  })

  test('neither listing can be a sister site\'s', () => {
    for (const url of [TRIPADVISOR_LISTING, GOOGLE_BUSINESS_PROFILE]) if (url) expect(url).not.toMatch(A_SISTERS)
    if (TRIPADVISOR_LISTING) expect(TRIPADVISOR_LISTING).toMatch(/^https:\/\/www\.tripadvisor\.[a-z.]+\/Attraction_Review-[^/]*MAPL_Tours_Bahamas/)
  })
})

describe('the contact page', () => {
  test('draws the same icons, named the same way', () => {
    const contact = readFileSync('components/ContactView.tsx', 'utf8')
    expect(contact).toContain('SOCIALS.map(')
    expect(contact).toMatch(/aria-label=\{s\.own \? `\$\{BRAND\} on \$\{s\.label\}` : s\.label\}/)
  })
})
