import { pageMetadata } from '@/lib/page-metadata'
import { BRAND } from '@/lib/region'
import HelpCenter from '@/components/HelpCenter'
import { HELP_CATEGORIES } from '@/lib/help-faqs'

export const metadata = pageMetadata({
  title: 'Help: Booking, Cancellations, Pickup and Payment',
  description: `Answers on booking, cancellations and refunds, pickup, payment and your account with ${BRAND}, and how to reach a person.`,
  path: '/help',
})

// FAQPage structured data, built from the same array the page renders, so
// Google can surface these answers directly in search and the two can never
// disagree.
function FaqJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: HELP_CATEGORIES.filter((c) => !c.markedUpOn).flatMap((c) =>
      c.faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      }))
    ),
  }
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  )
}

export default function HelpPage() {
  return (
    <>
      <FaqJsonLd />
      <HelpCenter />
    </>
  )
}
