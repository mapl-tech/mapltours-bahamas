import { pageMetadata } from '@/lib/page-metadata'
import { giftsCard, shareImage } from '@/lib/og/card-data'
import { GIFT_MIN, GIFT_MAX } from '@/lib/gift-cards'
import { BRAND } from '@/lib/region'
import GiftCardsView from '@/components/GiftCardsView'

export const metadata = pageMetadata({
  title: 'Nassau Gift Cards for Tours and Airport Rides',
  description: `Give a ${BRAND} gift card from $${GIFT_MIN} to $${GIFT_MAX.toLocaleString('en-US')}, good for any private tour or airport ride in Nassau and Paradise Island.`,
  path: '/gifts',
  // Its own card (/og/gifts: what a card buys and how long it lasts, a card face with no amount; lib/og/card-data).
  image: shareImage(giftsCard()),
})

export default function GiftsPage() {
  return <GiftCardsView />
}
