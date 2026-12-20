import { pageMetadata } from '@/lib/page-metadata'
import EditorialPage, { Section, ValueCard } from '@/components/EditorialPage'
import { BRAND, CONTACT_EMAIL, COUNTRY } from '@/lib/region'

export const metadata = pageMetadata({
  title: 'Accessibility',
  description: `How ${BRAND} makes its site, its rides and its tours work for every traveler, and how to tell us what you need.`,
  path: '/accessibility',
})

export default function AccessibilityPage() {
  return (
    <EditorialPage slug="accessibility" label="For Everyone" title="Accessibility">
      <Section title="Travel for Everyone">
        <p>We believe {COUNTRY} should be open to every traveler, regardless of ability. We keep improving how our site works for everyone, and we say clearly what each ride and tour asks of you before you book.</p>
      </Section>

      <Section title="Platform Accessibility">
        <ValueCard title="Website Standards" desc="We build to WCAG 2.2 AA: semantic HTML, measured color contrast, keyboard navigation and screen reader support, and we audit the booking pages against it. If something on the site does not work for you, tell us and we will fix it." />
        <ValueCard title="Language Support" desc="The interface is available in eight languages, chosen from the language switcher. Buttons, labels, prices and navigation are translated; some longer pages are English only." />
        <ValueCard title="Mobile Optimized" desc="Our platform is fully responsive and designed for touch-first interactions on mobile devices, with generous touch targets, clear typography, and high-contrast interfaces." />
      </Section>

      <Section title="Experience Accessibility">
        <ValueCard title="Airport Rides" desc="Every airport ride is private, so your driver takes the time you need. If you travel with a wheelchair or need a particular vehicle, write to us before you book and we will check what can be arranged." />
        <ValueCard title="Tours" desc="Our tours are by car or van, with short walks at each stop, and you can stay in the vehicle at any of them. The Queen's Staircase is 65 steps, and you can see it from the bottom without climbing. Older sights and the stalls at the Fish Fry have uneven ground. Write to us before booking and we will ask our local partner how a tour can work for you." />
        <ValueCard title="Food and Allergies" desc="Lunch on the longer tour is at a place you choose at the Fish Fry. Put allergies and dietary needs in the note at checkout, and your driver can point you to a kitchen that can help." />
      </Section>

      <Section title="Feedback">
        <p>We are always working to improve accessibility. If you encounter any barriers or have suggestions, please contact us at <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{CONTACT_EMAIL}</span>.</p>
      </Section>
    </EditorialPage>
  )
}
