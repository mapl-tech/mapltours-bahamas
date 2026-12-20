/// <reference types="react-dom/canary" />
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { preload } from 'react-dom'
import ExperienceDetail, { type ReelPausedInfo } from '@/components/ExperienceDetail'
import TourAboutSection, { TOURS_PATH } from '@/components/TourAboutSection'
import { experiences, getExperienceBySlug, reelPoster, type Experience } from '@/lib/experiences'
import { cheapestFare } from '@/lib/airport-transfers'
import { getPostBySlug } from '@/lib/blog'
import { createServiceClient } from '@/lib/supabase/service'
import { isMaplAccount } from '@/lib/creator'
import { pauseNotice } from '@/lib/tour-pause'
import { pageMetadata } from '@/lib/page-metadata'
import { shareImage, tourCard } from '@/lib/og/card-data'
import { breadcrumbList, orgRef } from '@/lib/structured-data'
import { SITE_ORIGIN } from '@/lib/region'
import {
  hoursWords,
  minGuestsLine,
  tourFaqs,
  tourGuideSlug,
  tourMetaDescription,
  tourPageTitle,
  tourPath,
  tourPausedSentence,
  tourPriceFacts,
} from '@/lib/tour-facts'

const SITE_URL = SITE_ORIGIN

/**
 * The tour's offer as structured data, from the price rule (lib/tour-facts tourPriceFacts, zonePrices underneath):
 * what the figure buys (per person, or one price for the group) and how many it is for, from the smallest party the
 * tour takes. Published as a bare number, a group price reads as a price per person to a shopping surface or an
 * answer engine, which then quotes a family four times it. A tour sold from more than one pickup area is an
 * AggregateOffer over its areas' prices. A paused tour (lib/tour-pause) has none: nothing is on sale.
 */
function tourOffer(exp: Experience, url: string) {
  const p = exp.pricing
  const price = tourPriceFacts(exp)
  const flatGroup = p.mode === 'group' && !p.perPersonAddon
  const min = exp.minGuests && exp.minGuests > 1 ? exp.minGuests : 1
  const minLine = minGuestsLine(exp)
  const unit = flatGroup
    ? {
        referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'C62', unitText: 'group' },
        description: `One price for the group, up to ${p.tierMax} people, with hotel or cruise port pickup.`,
      }
    : {
        referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'IE', unitText: 'person' },
        description: `Price per person, with hotel or cruise port pickup.${minLine ? ` ${minLine}` : ''}`,
      }
  const eligibleQuantity = {
    '@type': 'QuantitativeValue',
    minValue: min,
    ...(flatGroup ? { maxValue: p.tierMax } : {}),
    unitCode: 'IE',
    unitText: 'person',
  }
  const offerAt = (amount: number, areaName?: string) => ({
    '@type': 'Offer',
    url,
    price: amount,
    priceCurrency: 'USD',
    availability: 'https://schema.org/InStock',
    ...(areaName ? { areaServed: areaName } : {}),
    priceSpecification: { '@type': 'UnitPriceSpecification', price: amount, priceCurrency: 'USD', ...unit },
    eligibleQuantity,
  })
  if (price.areas.length > 1) {
    const prices = price.areas.map((a) => a.price)
    return {
      '@type': 'AggregateOffer',
      url,
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      lowPrice: Math.min(...prices),
      highPrice: Math.max(...prices),
      offerCount: price.areas.length,
      offers: price.areas.map((a) => offerAt(a.price, a.label)),
    }
  }
  return offerAt(price.amount, price.areas[0]?.label)
}

/** A paused tour's way on, for its card and the desktop panel (components/ExperienceDetail); null for a tour on sale. */
function pausedInfoFor(exp: Experience): ReelPausedInfo | null {
  const n = pauseNotice(exp.id)
  if (!n) return null
  const instead = experiences.find((e) => e.id === n.instead)
  const guide = getPostBySlug(tourGuideSlug(exp))
  return {
    reason: n.reason,
    instead: instead ? { title: instead.title, href: tourPath(instead) } : null,
    guide: guide ? { title: guide.title, href: `/blog/${guide.slug}` } : null,
  }
}

// Per-experience metadata so each of the commercial landing pages ranks on
// its own and gets a correct social preview. Without this, all experience
// URLs inherited the generic site title AND self-canonicalized to the
// homepage, telling Google to drop them from the index.
export async function generateMetadata({ params, searchParams }: {
  params: { slug: string }
  searchParams?: { clip?: string }
}): Promise<Metadata> {
  const exp = getExperienceBySlug(params.slug)
  if (!exp) {
    return { title: 'Experience not found', robots: { index: false, follow: false } }
  }

  // A shared clip (?clip=<id>) unfurls with the clip's own poster frame,
  // described as a guest's unless MAPL's own account posted it. Only
  // approved clips belonging to this experience qualify, the canonical stays
  // the clean experience URL so the variant never competes in search, and
  // any failure here quietly falls back to the standard experience metadata.
  let clipImage: string | undefined
  let clipAlt = `Guest clip from ${exp.title}`
  const clipId = searchParams?.clip
  if (clipId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clipId)) {
    try {
      const svc = createServiceClient()
      const { data: clip } = await svc
        .from('user_tour_videos')
        .select('thumbnail_path, status, experience_id, user_id')
        .eq('id', clipId)
        .maybeSingle()
      if (clip && clip.status === 'approved' && clip.experience_id === exp.id && clip.thumbnail_path) {
        const { data: pub } = svc.storage.from('tour-videos').getPublicUrl(clip.thumbnail_path)
        if (pub?.publicUrl) clipImage = pub.publicUrl
        if (isMaplAccount(clip.user_id)) clipAlt = `Clip from ${exp.title}`
      }
    } catch {
      // Metadata falls back to the experience defaults.
    }
  }
  // The words searched for first (Experience.seoTitle, 60 characters at most before the layout's brand suffix), then
  // a description that says what the tour is, that it is private, its hours and its price, all from the catalogue
  // (lib/tour-facts). A paused tour (lib/tour-pause) says why it is off sale and what to book instead, and stays out
  // of search results while its links are still followed.
  // The share image is the tour's own card (/og/tour/<slug>: its photo, title, hours and pickup, no price: lib/og/card-data); a
  // paused tour has none and shares the site's card, which offers nothing it cannot sell. A shared clip keeps its poster.
  const card = tourCard(exp)
  return pageMetadata({
    title: tourPageTitle(exp),
    description: tourMetaDescription(exp, experiences),
    path: tourPath(exp),
    image: clipImage ? { url: clipImage, alt: clipAlt } : card ? shareImage(card) : undefined,
    noindex: !!pauseNotice(exp.id),
  })
}

// A tap on Add to Trip between first paint and React attaching was dropped:
// React 18 does not replay discrete events. This runs from the server HTML,
// records the tap on window and presses the button; the Reel's mount effect
// (components/ExperienceDetail) replays it once and clears the class. Inline
// and nonce-less: the CSP is report-only today; if a nonce-based CSP is ever
// enforced this script needs the nonce.
const EARLY_TAP_SCRIPT = `document.addEventListener('click',function(e){
if(window.__maplHydrated===true)return;
var t=e.target&&e.target.closest?e.target.closest('.reel-cta'):null;
if(!t)return;
var s=t.getAttribute('data-slug');
if(!s)return;
window.__maplEarlyTap={slug:s,at:Date.now()};
t.classList.add('reel-cta--pressed');
},true);`

export default function ExperienceRoute({ params }: { params: { slug: string } }) {
  // 404 unknown slugs so they don't render an empty shell and so Google
  // doesn't index junk URLs.
  const exp = getExperienceBySlug(params.slug)
  if (!exp) notFound()

  // The requested tour opens the feed, and its poster is the first large
  // paint. Nothing pointed the browser at it: the only image preload in the
  // head was the rail's 2 KB logo. reelPoster is the reel's own rule, so this
  // is the same request the reel's photo (or its <video poster>) makes.
  preload(reelPoster(exp), { as: 'image', fetchPriority: 'high' })

  // One graph for the page: the tour (its offer from the price rule; none for a paused tour, whose description opens
  // on why it is off sale), the questions its page answers, in the same words, and where it sits in the site. The
  // business is the layout's Organization, by @id. No ratings: the catalogue holds none, and Google wants a rating's
  // reviews on the page.
  const url = `${SITE_URL}${tourPath(exp)}`
  const pausedSentence = tourPausedSentence(exp, experiences)
  const faqs = tourFaqs(exp)
  const trip = {
    '@type': 'TouristTrip',
    '@id': `${url}#tour`,
    url,
    name: exp.title,
    description: [
      pausedSentence,
      exp.about ?? exp.description,
      exp.included?.length ? `Included: ${exp.included.join('; ')}.` : null,
      exp.notIncluded?.length ? `Not included: ${exp.notIncluded.join('; ')}.` : null,
      `Private for your group, ${hoursWords(exp)} from hotel pickup to drop-off.`,
      exp.fromHotel ?? null,
    ].filter(Boolean).join(' '),
    // Absolute: Google discards relative image URLs in structured data.
    image: exp.image.startsWith('http') ? exp.image : `${SITE_URL}${exp.image}`,
    touristType: exp.tags,
    provider: orgRef,
    brand: orgRef,
    ...(pausedSentence ? {} : { offers: tourOffer(exp, url) }),
  }
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      trip,
      ...(faqs.length
        ? [{
            '@type': 'FAQPage',
            '@id': `${url}#faq`,
            mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
          }]
        : []),
      breadcrumbList([['Home', '/'], ['Tours', TOURS_PATH], [exp.title, tourPath(exp)]], `${url}#breadcrumb`),
    ],
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script dangerouslySetInnerHTML={{ __html: EARLY_TAP_SCRIPT }} />
      {/* "About this tour" is rendered here, on the server, and handed to the reel for the tour's own card: the
          page's HTML holds every fact, the questions and the ways on (components/TourAboutSection). */}
      <ExperienceDetail
        slug={params.slug}
        about={<TourAboutSection exp={exp} rideFrom={cheapestFare('one_way')} />}
        paused={pausedInfoFor(exp)}
      />
    </>
  )
}
