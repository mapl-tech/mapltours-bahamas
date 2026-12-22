import { pageMetadata } from '@/lib/page-metadata'
import EditorialPage, { Section } from '@/components/EditorialPage'
import { singleExperiences, packageExperiences } from '@/lib/experiences'
import { DESTINATIONS as TRANSFER_DESTINATIONS, ZONES, isHotelRow } from '@/lib/airport-transfers'
import { HOME_AIRPORT, airportLabel } from '@/lib/airports'
import { BRAND, CONTACT_EMAIL, COUNTRY, HOME_CITY } from '@/lib/region'
import { toursPickupPhrase } from '@/lib/tour-facts'

export const metadata = pageMetadata({
  title: 'Press and Media Kit',
  description: `Facts, logos and a media contact for journalists covering ${BRAND}: private airport rides and tours in Nassau and Paradise Island.`,
  path: '/press',
})

// Counted from the live catalogue and the fare card, never typed: a press
// page is the one page a journalist will check.
const TOURS_ON_SALE = singleExperiences.length + packageExperiences.length
const HOTELS = new Set(TRANSFER_DESTINATIONS.filter(isHotelRow).map((d) => d.hotelId)).size
/** The parts of the island the rides serve, each once. */
const AREAS_SERVED = new Set(Object.values(ZONES).map((z) => z.area)).size

export default function PressPage() {
  return (
    <EditorialPage slug="press" label="Media" title="Press & Media">
      <Section title={`About ${BRAND}`}>
        {/* The examples name what is in the catalogue today. Where the tours pick up is worked out from their own pickup
            lines (lib/tour-facts toursPickupPhrase): the ride to the dolphins never starts at the ship. */}
        <p>{BRAND} sells private rides from {airportLabel(HOME_AIRPORT)} to hotels, villas and the cruise port in Nassau and on Paradise Island, {COUNTRY}, and private tours: the Queen&rsquo;s Staircase and Fort Charlotte, the marching flamingos at Ardastra Gardens, lunch at the Fish Fry, or a driver for half a day. The tours come with {toursPickupPhrase()}. It is the sister of MAPL Tours Jamaica.</p>
        <p style={{ marginTop: 16 }}>The site sells {TOURS_ON_SALE} tours alongside fixed-fare airport rides to {HOTELS} hotels, all run by one licensed local operator in Nassau.</p>
      </Section>

      {/* "In the News" is deliberately absent: there is no coverage yet, and a
          press page inventing its own press is the single least defensible
          thing on a site. Restore it when there is real coverage, and name the
          publication and the date so it can be verified. The same goes for a
          founding year, ratings or reviews: none is quoted until it is real. */}

      <Section title="Key facts">
        {/* A fact sheet a journalist can lift: each value from the catalogue, the fare card or lib/region, never
            typed; the values set larger than their labels so they read as the facts. */}
        <dl className="press-facts">
          {[
            { label: 'Operates in', value: `${HOME_CITY}, ${COUNTRY}` },
            { label: 'Serves', value: `${AREAS_SERVED} parts of New Providence and Paradise Island` },
            { label: 'Airport rides', value: `From ${airportLabel(HOME_AIRPORT)} to ${HOTELS} hotels, villas and the cruise port` },
            { label: 'Tours', value: `${TOURS_ON_SALE} private tours of Nassau` },
            { label: 'Sister brand', value: 'MAPL Tours Jamaica' },
            { label: 'Media contact', value: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}` },
          ].map((item) => (
            <div key={item.label} className="press-fact">
              <dt>{item.label}</dt>
              <dd>{item.href ? <a href={item.href}>{item.value}</a> : item.value}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Brand assets">
        <p>Our logo and icon, free to use in coverage of {BRAND}. Please keep the logo whole and unaltered.</p>
        <ul className="press-assets">
          {[
            { label: 'Logo, for light backgrounds', meta: 'SVG', href: '/mapl-logo.svg' },
            { label: 'Logo, for dark backgrounds', meta: 'SVG', href: '/mapl-logo-dark.svg' },
            { label: 'Icon', meta: 'PNG, 1024 by 1024 pixels', href: '/brand/mapl-icon-1024.png' },
          ].map((a) => (
            <li key={a.href}>
              <a href={a.href} download>
                <span>{a.label}</span>
                <span className="press-assets-meta">{a.meta}, download</span>
              </a>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Media inquiries">
        <p>For interviews, facts to check or photographs, write to <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: 'var(--accent)', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 3 }}>{CONTACT_EMAIL}</a>. A person replies within 24 hours.</p>
      </Section>
    </EditorialPage>
  )
}
