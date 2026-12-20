import { describe, test, expect, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The editorial chrome (banner image, footer) is irrelevant to what the policy
// says; render its sections as plain markup.
vi.mock('@/components/EditorialPage', () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  Section: ({ title, children }: { title: string; children: ReactNode }) => (
    <section data-title={title}>{children}</section>
  ),
}))

import PrivacyPage from '../../app/privacy/page'
import { CONSENT_COUNTRIES } from '../../lib/consent'

/**
 * Every paid booking is copied to the ops Google Calendar by the Stripe
 * webhook (lib/google-calendar.ts): the guest's name, phone, hotel or pickup
 * place, party size, times and, for transfers, flight numbers. A processor
 * that receives that much has to be named in "Who we share data with".
 */

const html = renderToStaticMarkup(<PrivacyPage />)
const text = (fragment: string) =>
  fragment
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&rsquo;/g, "'")

const sharing = text(html.match(/<section data-title="Who we share data with">([\s\S]*?)<\/section>/)?.[1] ?? '')

describe('privacy policy processor list', () => {
  test('names Google as the calendar processor, with what it receives', () => {
    const googleItem = text(html.match(/<li><strong>Google<\/strong>[\s\S]*?<\/li>/)?.[0] ?? '')
    expect(googleItem, 'a <li> for Google in the processor list').not.toBe('')
    expect(sharing).toContain(googleItem)
    expect(googleItem).toMatch(/Google Calendar/)
    for (const field of ['name', 'phone number', 'hotel or pickup', 'flight numbers']) {
      expect(googleItem).toContain(field)
    }
  })

  test('keeps the existing processors', () => {
    for (const name of ['Stripe', 'Wise', 'Resend', 'Supabase', 'Google Analytics & Hotjar']) {
      expect(sharing).toContain(name)
    }
  })

  test('keeps the last-updated line on or after the change', () => {
    expect(text(html)).toContain('This Privacy Policy was last updated on December 20, 2026.')
  })

  test('names Google Ads, whose tag the site loads beside the analytics tools (owner, Nov 14 2026)', () => {
    // components/Trackers.tsx has configured the Google Ads tag on the same gtag as GA4 since launch; the
    // policy covered Meta's advertising in detail and said nothing of Google's. Change the two together.
    const trackers = readFileSync(resolve(process.cwd(), 'components/Trackers.tsx'), 'utf8')
    // The Google Ads tag is configured on the GA4 tag once this site has an Ads account (lib/region ANALYTICS).
    expect(trackers).toContain("gtag('config', '${ANALYTICS.googleAds}')")
    const raw = text(html.match(/<li><strong>Google Ads<\/strong>[\s\S]*?<\/li>/)?.[0] ?? '')
    expect(raw, 'a <li> for Google Ads in the processor list').not.toBe('')
    expect(sharing).toContain(raw)
    const item = raw.replace(/\u2019/g, "'")
    expect(item).toContain('We advertise on Google Search')
    expect(item).toContain("Google's advertising tag on our site lets Google record visits to our pages and set its own cookies")
    // True only while nothing hands the tag a guest's details: no enhanced conversions, no user_data.
    // (`ad_user_data` is not that: it is the consent key in Trackers' one gtag('consent') line, which says the
    // visitor agreed to their visit being used for ads. It carries no details, and the pattern steps over it.)
    expect(item).toContain('We do not send Google your name, email address or phone number for advertising')
    for (const f of ['components/Trackers.tsx', 'lib/analytics.ts']) expect(readFileSync(resolve(process.cwd(), f), 'utf8'), f).not.toMatch(/(?<!ad_)user_data|enhanced_conversion|allow_enhanced_conversions/)
    expect('gtag("set", "user_data", {})').toMatch(/(?<!ad_)user_data/)
    expect("{ ad_user_data: 'granted' }").not.toMatch(/(?<!ad_)user_data/)
    // One gate for every tag: a visitor who sends Do Not Track or Global Privacy Control gets none of them.
    expect(item).toContain('with Do Not Track or Global Privacy Control enabled, it does not load')
    expect(trackers).toContain("const allowed = tracked && decision === 'allow'")
    expect(trackers).toContain('{allowed && <>')
  })

  test('the Cookies section says our analytics and advertising partners set cookies of their own', () => {
    const cookies = text(html.match(/<section data-title="Cookies">([\s\S]*?)<\/section>/)?.[1] ?? '').replace(/\s+/g, ' ')
    expect(cookies).toContain('Our analytics and advertising partners (Google, Meta and Hotjar) set cookies of their own to measure visits and the results of our ads; none of them load when your browser sends Do Not Track or Global Privacy Control.')
    // What it already said stays.
    expect(cookies).toContain('show your booking confirmation only on the device you booked on')
    // The cookie question (lib/consent, components/ConsentPrompt), since Nov 14 2026. Change the two together.
    expect(cookies).toContain('If you are in the United Kingdom, the European Union, the wider European Economic Area or Switzerland, none of them load until you say yes when we ask, and booking works the same whichever you choose.')
    // The four places named are the ones lib/consent asks in: the EU and EEA lists, the UK, and Switzerland.
    for (const c of ['GB', 'FR', 'NO', 'CH']) expect(CONSENT_COUNTRIES, c).toContain(c)
    expect(cookies).toContain('Wherever you are, you can turn them off, or back on, at any time: use the Cookie Preferences button below, or the link of the same name in the footer of this page.')
    // Both are there: the button in this section, and the footer this page is given (EditorialPage renders Footer).
    expect(html.match(/<section data-title="Cookies">([\s\S]*?)<\/section>/)?.[1] ?? '').toContain('<button type="button" class="cookie-prefs-btn">Cookie Preferences</button>')
    expect(readFileSync(resolve(process.cwd(), 'components/EditorialPage.tsx'), 'utf8')).toContain('<Footer />')
    // One cookie: an answer, or "na" for a visitor outside those places, and when it was written. Nothing else (lib/consent consentCookie).
    expect(cookies).toContain('To remember your answer, or that we did not need to ask, we keep one cookie of our own, and it holds nothing else.')
    expect(readFileSync(resolve(process.cwd(), 'components/Footer.tsx'), 'utf8')).toContain("onClick={(e) => requestConsentPrompt(e.currentTarget)}>{t('Cookie Preferences')}</button>")
  })

  test('names the business responsible for the data, and no address (owner, Nov 11 2026)', () => {
    const commitment = text(html.match(/<section data-title="Our commitment">([\s\S]*?)<\/section>/)?.[1] ?? '')
    expect(commitment).toContain('MAPL Tours Bahamas is the trading name of MAPL Tours Limited, a company registered in Jamaica')
    expect(commitment).toContain('MAPL Tours Limited is the business responsible for the personal information this Policy describes')
    expect(commitment).not.toMatch(/\b(Road|Street|Avenue|Box)\b/i)
  })

  test('says which hashed details a booking shares with Meta, through the pixel and the server', () => {
    // lib/analytics rememberPurchaseMatch (the pixel's Purchase) and
    // lib/meta-capi (the Conversions API) send these since Oct 17 2026.
    const meta = text(html.match(/<section data-title="Advertising with Meta \(Facebook and Instagram\)">([\s\S]*?)<\/section>/)?.[1] ?? '')
    // What the pixel really does (measured Oct 18 2026, fbevents 2.9.419):
    // the Purchase's advanced matching, then the same details on every later
    // event until a reload, and the dataset's automatic matching on a tap.
    expect(meta).toContain('It also sends Meta the email address, phone number and name you type on our site, in hashed form')
    expect(meta).toContain('even if you do not book')
    expect(meta).toContain('Once it has them, it keeps sending them with everything else it records as you move around our site, until you reload the page or close the tab')
    expect(meta).toContain('For a booking we add your phone number, name and, if you gave it, your country, also in hashed form, and the amount paid')
    expect(meta).toContain('If your browser sends Do Not Track or Global Privacy Control, the Meta pixel does not load')
    // A hashed phone or name can be recovered by guessing; never claim otherwise.
    expect(meta).not.toMatch(/cannot be read/)
  })

  test('has no em dashes', () => {
    expect(html).not.toContain('—')
    expect(html).not.toContain('&mdash;')
  })

  test('says what the AI assistant connector receives and keeps', () => {
    const t = text(html)
    expect(t).toContain('Requests from AI assistants')
    expect(t).toContain('Our logs record which tool was used, never what you asked')
  })
})

describe('privacy policy on trip tips', () => {
  const uses = text(html.match(/<section data-title="How we use your information">([\s\S]*?)<\/section>/)?.[1] ?? '').replace(/\u2019/g, "'")

  test('the tips box starts unticked for everyone, as lib/trip-tips.ts has it since Sept 26 2026', () => {
    expect(uses).toContain('only if you tick the trip tips box when you ask for your code (it starts unticked for everyone)')
    expect(uses).not.toMatch(/starts ticked/)
  })

  test('a booking changes the tips to ones about the trip, it does not stop them', () => {
    expect(uses).toContain("the tips change: instead of the general ones, we send a few about your own trip, using your first name and your booking's dates, flights, hotel or pickup place, party size and tours, until the trip ends.")
  })

  test('it names every booking field the trip tips print (lib/trip-tips/plan.ts TripFacts)', () => {
    // TripFacts: firstName, hotel (a ride's hotel, or a tour's pickup), arrival/departure (dates, times, flights), tours, passengers.
    for (const field of ['first name', 'dates', 'flights', 'hotel or pickup place', 'party size', 'tours']) expect(uses).toContain(field)
    expect(uses).not.toMatch(/welcome tips stop/)
  })

  test('the referral program, as the owner approved it on Nov 26 2026: what partners give us, what they see of a guest, and Wise', () => {
    const all = text(html)
    expect(all).toContain('Referral partners, if we invite you to refer guests: your name, email address and business name, the codes you make, and the bookings made with them.')
    expect(all).toContain('we keep only the account holder’s name, the last four digits, and whether it is a personal or business account.')
    expect(sharing).toContain('Referral partners, if you book with a partner’s code, that partner sees the tour or ride, its dates, the code and what you paid, so they can see what they earned; never your name, email address, phone number, hotel or flights.')
    expect(sharing).toContain('Wise, sends our referral partners their payouts. It receives the bank details a partner enters and the amount of each payout.')
  })
})
