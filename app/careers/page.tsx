import { pageMetadata } from '@/lib/page-metadata'
import Link from 'next/link'
import EditorialPage, { Section } from '@/components/EditorialPage'
import { BRAND, CONTACT_EMAIL, COUNTRY } from '@/lib/region'

export const metadata = pageMetadata({
  title: 'Careers',
  description: `Working with ${BRAND}: no open roles today, and always glad to hear from drivers, tour operators and hosts in ${COUNTRY}.`,
  path: '/careers',
})

export default function CareersPage() {
  return (
    <EditorialPage slug="careers" label="Join Us" title="Careers at MAPL&nbsp;Tours&nbsp;Bahamas">
      <Section title="No open roles right now">
        <p>{BRAND} is the sister of MAPL Tours Jamaica and MAPL Tours Dominican Republic. One licensed local operator in Nassau drives every airport ride and runs every tour. There are no open positions right now. When that changes, this page will say so, and the roles on it will be real.</p>
      </Section>

      <Section title="Drive or host with us">
        <p>If you run airport transfers or tours in {COUNTRY} and want bookings from the site, the <Link href="/partner" style={{ color: 'var(--accent)', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 3 }}>Partner page</Link> explains how we work together and what we need from you.</p>
      </Section>

      <Section title="Say hello anyway">
        <p>If you would like to work with us in some other way, write to <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{CONTACT_EMAIL}</span> with a few lines about what you do. We read everything and reply when there is something real to talk about.</p>
      </Section>
    </EditorialPage>
  )
}
