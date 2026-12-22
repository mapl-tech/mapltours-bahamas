import { pageMetadata } from '@/lib/page-metadata'
import EditorialPage, { Section, ValueCard } from '@/components/EditorialPage'
import { ADMIN_CHARGE_PERCENT, CANCELLATION_WINDOW_HOURS } from '@/lib/refund-pricing'
import { BRAND, CONTACT_EMAIL } from '@/lib/region'
import { toursPickupPhrase } from '@/lib/tour-facts'

export const metadata = pageMetadata({
  title: 'Safety',
  description: `How ${BRAND} keeps you safe: licensed local drivers, private rides with your driver named before pickup, private tours, and a person on email.`,
  path: '/safety',
})

export default function SafetyPage() {
  return (
    <EditorialPage slug="safety" label="Your Safety" title="Safety at MAPL&nbsp;Tours&nbsp;Bahamas">
      <Section title="Who looks after you">
        <p>Every airport ride we sell is private: your party, your driver, your vehicle. Nobody is pooled, nobody waits at a meeting point, and the person driving you is the person named in your email. Our tours are just as private and run by the same licensed local operator in Nassau, with {toursPickupPhrase()}. Here is what that means in practice, and what we ask of you.</p>
      </Section>

      <Section title="How We Keep You Safe">
        <ValueCard title="Licensed drivers" desc="Our local partner drives licensed taxis and works in Nassau all year, so the person at the wheel knows the island's roads, its traffic and where to stop." />
        <ValueCard title="Your driver, by name" desc="Before your airport pickup you receive your driver's name, the vehicle, its plate and how to reach them, so you know who is meeting you before you see them." />
        <ValueCard title="Met at arrivals" desc="For airport rides your flight is tracked, so a late landing is no surprise, and your driver waits for you at arrivals with your name." />
        <ValueCard title="Nothing you did not ask for" desc="Tours go at your pace. There is nothing strenuous on any of them, and no stop you have to make: tell your driver what you would like to see, and what you would rather skip." />
        <ValueCard title="Tell us before you go" desc="There is a note box at checkout. Use it for medical conditions, mobility limits, allergies and children's ages, so they are known before the day rather than found out on the road." />
        <ValueCard title="A person on email" desc={`Write to ${CONTACT_EMAIL} and a person replies within 24 hours. On the day of an airport ride, your driver's own number is the fastest line, and your confirmation email has everything you need in one place.`} />
        <ValueCard title="Travel insurance" desc={`We recommend every guest carries travel insurance for the trip. Cancellation on every booking is flexible within ${CANCELLATION_WINDOW_HOURS} hours of booking, less a ${ADMIN_CHARGE_PERCENT} administration charge; after that the booking is committed to your driver.`} />
      </Section>

      <Section title="Traveler Tips">
        <p>A few habits make any day out in Nassau easier:</p>
        <ul style={{ marginTop: 12, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <li>Cars drive on the left: look right first before you step off the curb</li>
          <li>Swim where others are swimming, and ask your driver which beach is calm that day</li>
          <li>Drink water and wear sunscreen; the sun is strong all year, even with a breeze</li>
          <li>Tell us about medical conditions or physical limits when you book, not at the start of the tour</li>
          <li>Keep valuables out of sight, and leave passports in the hotel or ship&rsquo;s safe unless you need them</li>
          <li>Keep your booking confirmation on your phone; it carries your booking reference and, for an airport ride, your driver&rsquo;s contact</li>
        </ul>
      </Section>
    </EditorialPage>
  )
}
