import { pageMetadata } from '@/lib/page-metadata'
import { BRAND } from '@/lib/region'
import ContactView from '@/components/ContactView'

export const metadata = pageMetadata({
  title: 'Contact Us',
  description: `Write to ${BRAND} about an airport ride, a tour or a booking in Nassau or on Paradise Island. A person replies within 24 hours.`,
  path: '/contact',
})

export default function ContactPage() {
  return <ContactView />
}
