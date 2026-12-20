import { pageMetadata } from '@/lib/page-metadata'
import PartnerView, { type PartnerReferralTerms } from '@/components/PartnerView'
import { singleExperiences, packageExperiences } from '@/lib/experiences'
import { CANCELLATION_WINDOW_HOURS } from '@/lib/refund-pricing'
import { DEFAULT_COMMISSION_PERCENT, MAX_LIVE_CODES, PAYOUT_DAY_OF_MONTH, REFERRAL_DISCOUNT_PERCENT, percentText } from '@/lib/referrals/rules'

/**
 * The referral program's figures, read from the rules the program itself runs
 * on (lib/referrals/rules, the same numbers the referral terms print), so this
 * page can only say what the program pays. Read here, on the server, because
 * the rules module imports the whole fare card.
 */
const REFERRAL: PartnerReferralTerms = {
  rate: percentText(DEFAULT_COMMISSION_PERCENT),
  discount: percentText(REFERRAL_DISCOUNT_PERCENT),
  maxCodes: MAX_LIVE_CODES,
  payoutDay: PAYOUT_DAY_OF_MONTH,
  windowHours: CANCELLATION_WINDOW_HOURS,
}

export const metadata = pageMetadata({
  title: 'Partner With Us: List an Experience or Refer Guests',
  description: `Guides, tour companies, drivers and restaurants: reach travelers before they land. Hotels, hosts and creators: your guests get ${REFERRAL.discount} off and you earn ${REFERRAL.rate}.`,
  path: '/partner',
})

export default function PartnerPage() {
  // Counted here, on the server, so the page's sentence about what is on the
  // site is always the catalogue's own count and the lists stay out of the
  // browser bundle. Tours on sale only: a paused tour keeps its page but is
  // not offered.
  return (
    <PartnerView
      experienceCount={singleExperiences.length + packageExperiences.length}
      referral={REFERRAL}
    />
  )
}
