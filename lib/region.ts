/**
 * What makes this site MAPL Tours Bahamas, in one place.
 *
 * Built on Dec 20 2026 from the code of the family's sister sites (CLAUDE.md, "Where this came from"). Anything that names the country, the brand, the domain or an account reads
 * it from here, never a typed value (tests/unit/region.spec.ts).
 *
 * The clock is not here. Nassau changes its clocks twice a year, so no number on this site can be "the offset":
 * lib/local-time asks the time-zone database for it, moment by moment.
 *
 * Pure constants, safe in the browser, the server and the emails.
 */

export const BRAND = 'MAPL Tours Bahamas'
/** The country's name as its people and its government write it, article and capital: "in The Bahamas". */
export const COUNTRY = 'The Bahamas'
/** Its name before another noun: "your Bahamas trip", "a Bahamas airport ride". */
export const COUNTRY_SHORT = 'Bahamas'
export const COUNTRY_CODE = 'BS'
/** Where every ride and tour runs: New Providence and Paradise Island, which guests call Nassau. */
export const HOME_CITY = 'Nassau'
/**
 * The site's address. A stand-in until the owner registers a domain for this brand (GO-LIVE.md, step 1; the deploy
 * guard refuses to publish before it is confirmed, lib/partner-status.json `domain`): a sister site ran for a
 * week on a domain nobody had bought, and every sign-in and every email address pointed at nothing.
 */
export const SITE_HOST = 'mapltoursbahamas.com'
export const SITE_ORIGIN = `https://${SITE_HOST}`
/** The mailbox guests and partners write to. It has to exist before launch (GO-LIVE). */
export const CONTACT_EMAIL = `contact@${SITE_HOST}`

/** Nassau's zone in the time-zone database. Read through lib/local-time, which knows winter time from summer time. */
export const TIME_ZONE = 'America/Nassau'
/** How a trip's times are labelled wherever a guest might wonder whose clock they are on. */
export const TIME_LABEL = 'Nassau time'

/**
 * The welcome discount code: the popup's code, the third cart reminder's and the prospect trip tips'. The owner named
 * it on Dec 23 2026 ("The code for this site is BAHAMAS5 make sure it is perfect"), and its coupon was made that day
 * in this site's own database, as the office's Coupons page saves one: 5% off a ride or a tour, once per email, no
 * overall limit, no minimum and no end date. A code works only while a coupon of that code is active there.
 */
export const WELCOME_CODE = 'BAHAMAS5'
/**
 * What the welcome code takes off, as the popup, its email and the reminders say it. The popup's sign-up hands the code
 * out only while its coupon still takes exactly this, on a ride or a tour, for anyone, with no minimum and no end date
 * (lib/welcome-lead `welcomeCodeProblem`): a code changed on the Coupons page would make those words untrue.
 */
export const WELCOME_PERCENT = 5

/** This site's own sign-in accounts (Supabase user ids in this site's database), whose clips are the brand's. None yet. */
export const OWN_ACCOUNT_IDS: readonly string[] = []

/**
 * The brand's own social accounts (Dec 22 2026; the owner: "social profiles are all mapltoursbahamas", then "This is
 * facebook" with its Page, which has no username yet, so its address is its name and id). Each was opened that day as a
 * visitor who is not signed in and read as "MAPL Tours Bahamas". TikTok answered "Couldn't find this account" for
 * @mapltoursbahamas, so it stays null until its address is known. The footer and the contact page show every
 * platform's icon all the same, as on the sister site (owner, Dec 12 2026: "put the social media icons up even if we
 * dont have links yet, just make them link to the social media platforms"): an account linked here replaces its
 * platform's home page (components/Socials). Only an account here is the brand's own, so nothing else (structured
 * data, llms.txt) may treat a platform's home page as one. Never a sister site's.
 */
export const SOCIAL_LINKS: { instagram: string | null; tiktok: string | null; facebook: string | null; youtube: string | null } = {
  instagram: 'https://www.instagram.com/mapltoursbahamas/',
  tiktok: null,
  facebook: 'https://www.facebook.com/people/MAPL-Tours-Bahamas/61598016687132/',
  youtube: 'https://www.youtube.com/@mapltoursbahamas',
}

/** The brand's Tripadvisor listing, once the owner opens one. Until then the footer's "Find us on" is not drawn. */
export const TRIPADVISOR_LISTING: string | null = null

/** The brand's Google Business Profile on Google Maps, once the owner opens one. */
export const GOOGLE_BUSINESS_PROFILE: string | null = null

const SOCIAL_NAMES: Record<keyof typeof SOCIAL_LINKS, string> = { instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', youtube: 'YouTube' }

/**
 * Every profile that is the brand's own, by name: its social accounts that exist, then its Tripadvisor and Google
 * listings. What the structured data says the business is the same as (lib/organization-ld sameAs), and where
 * llms.txt says to find it. Empty until the first one is opened.
 */
export function brandProfiles(): { name: string; url: string }[] {
  const socials = (Object.keys(SOCIAL_LINKS) as (keyof typeof SOCIAL_LINKS)[])
    .flatMap((k) => { const url = SOCIAL_LINKS[k]; return url ? [{ name: SOCIAL_NAMES[k], url }] : [] })
  const listings: { name: string; url: string | null }[] = [{ name: 'Tripadvisor', url: TRIPADVISOR_LISTING }, { name: 'Google Maps', url: GOOGLE_BUSINESS_PROFILE }]
  return [...socials, ...listings.filter((l): l is { name: string; url: string } => !!l.url)]
}

/** Each platform's own home page: where its icon links until the brand's account is in SOCIAL_LINKS. */
export const SOCIAL_PLATFORM_HOMES: Record<keyof typeof SOCIAL_LINKS, string> = {
  instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/',
  facebook: 'https://www.facebook.com/',
  youtube: 'https://www.youtube.com/',
}

/** The handle the brand will use on every platform, shown on its own clips. To be registered with the accounts. */
export const SOCIAL_HANDLE = 'mapltoursbahamas'

/**
 * Features that can be switched off without deleting their code.
 */
export const FEATURES = {
  /**
   * The 5% welcome popup (components/CouponPopup), on since Dec 23 2026 (the owner: "yes, build it and turn it on").
   * Its sign-up is this site's own (app/api/lead, lib/welcome-lead-server): the code email from this site, the guest's
   * HubSpot contact in this site's portal, never a sister site's list. It hands the code out only while the coupon
   * still matches its words (WELCOME_PERCENT).
   */
  couponPopup: true,
  /**
   * Whether the driver portal (/driver) shows tour bookings and lets a fleet manager change them
   * (lib/driver-portal-data, lib/dispatch-change-server). On: one partner drives the rides and runs the tours. Turn it
   * off if the two are ever different companies, because a tour guest's name, hotel and phone are then not the ride
   * partner's business.
   */
  toursInDriverPortal: true,
}

/**
 * The site's own Google sign-in client, public by nature: the web client "MAPL Tours Bahamas" in the Google Cloud
 * project mapl-tours-bahamas, owned by the brand's account contact@mapltoursbahamas.com, its one origin
 * https://mapltoursbahamas.com (Dec 22 2026; the owner: "do this for me"). The same ID, with its secret, is Supabase's
 * Google provider. Never a sister site's: Google's window would name that site.
 */
export const GOOGLE_SIGN_IN_CLIENT_ID: string | null = '714931216208-i019dmtnaf3cob9iqdmfo22esdflp5qa.apps.googleusercontent.com'

/**
 * This site's own analytics accounts, public by nature. One that is null loads nothing (components/Trackers). Never put
 * a sister site's ids here: its properties and ad audiences would fill with Bahamas visitors
 * (tests/unit/region.spec.ts refuses them).
 */
export const ANALYTICS: { ga4: string | null; ga4InContainer: boolean; googleAds: string | null; metaPixel: string | null; hotjar: number | null; gtm: string | null } = {
  // This site's Google Analytics 4 property: the Google tag inside the Tag Manager container below (its published
  // container, read Dec 22 2026, holds this one property and no other). The site's own events name it (lib/analytics
  // send_to), and Google's off switch for a visitor who says no is keyed by it. The server's purchase report
  // (lib/ga4-server) waits for a GA4_API_SECRET from this property, on Netlify.
  ga4: 'G-PJYVWSNSGH',
  // True when the Tag Manager container below loads and configures ga4 itself: a second config would count every page
  // view twice (components/Trackers). It does: page views and enhanced measurement.
  ga4InContainer: true,
  googleAds: null,
  // This site's Meta dataset "MAPL Tours Bahamas" (Dec 22 2026; the owner: "can you add a pixel to this site and its own ads
  // account?"), on its own ad account "MAPL Tours Bahamas" (act_3077290119277450) in the owner's portfolio "MAPL Tours
  // Jamaica", and connected to that ad account alone. The server reports purchases to it too (lib/meta-capi: META_PIXEL_ID,
  // this same id, and META_CAPI_TOKEN, both on Netlify).
  metaPixel: '1696564061843762',
  // The owner's Hotjar site "MAPL Tours Bahamas" (Dec 22 2026: "This is the trcking codes for Hotjar"), loaded as Hotjar's own
  // snippet loads it, behind the same gate as every tag, and never on the staff pages (lib/tracker-gate NO_TRACKER_PATHS).
  hotjar: 6858237,
  // The owner's Tag Manager container (Dec 22 2026: "This is the analytics script"), loaded as Google's own snippet
  // loads it (gtm.js, then gtag('js')), after the consent line and only where components/Trackers allows tags at all.
  gtm: 'GTM-KF9ZBM9D',
}
