import { SITE_ORIGIN } from './region'

/**
 * The site's own entities in structured data, named once by @id so every page's JSON-LD points at the same business
 * and site rather than restating them (app/layout.tsx declares the Organization, the home page the WebSite).
 */
export const ORGANIZATION_ID = `${SITE_ORIGIN}/#organization`
export const WEBSITE_ID = `${SITE_ORIGIN}/#website`

/** A reference to the business, for `provider`, `brand` and `publisher`. */
export const orgRef = { '@id': ORGANIZATION_ID } as const

/** A BreadcrumbList from [name, path] pairs, the last being the page itself. Paths are made absolute on this site. */
export function breadcrumbList(items: Array<[name: string, path: string]>, id?: string) {
  return {
    '@type': 'BreadcrumbList',
    ...(id ? { '@id': id } : {}),
    itemListElement: items.map(([name, path], i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name,
      item: path === '/' ? SITE_ORIGIN : path.startsWith('http') ? path : `${SITE_ORIGIN}${path}`,
    })),
  }
}
