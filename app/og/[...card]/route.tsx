import { allCards, cardAt } from '@/lib/og/card-data'
import { cardResponse } from '@/lib/og/render'

/**
 * The share cards, one per page (lib/og/card-data says what each shows, lib/og/render draws it): /og/home,
 * /og/explore, /og/gifts, /og/transfers, /og/tour/<slug>, /og/area/<area>, /og/hotel/<id> and /og/blog/<slug>.
 *
 * Every card is drawn at build time and served as a static PNG: the fonts and photos are read from the project then,
 * never at request time. A card that is not in the list (a paused tour, a hotel page out of search results, a typo)
 * is a 404. Each page's metadata names its card with a version token (?v=), a hash of what the card shows, so a new
 * price or photo arrives under a new address however long a chat app or a CDN keeps the old one; the token itself
 * changes nothing here.
 *
 * Outside /api/ on purpose: robots.txt closes /api/ to every crawler, and X's crawler (Twitterbot) obeys it, so a card
 * there would never be fetched.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-static'
export const dynamicParams = false

export function generateStaticParams(): { card: string[] }[] {
  return allCards().map((c) => ({ card: c.segments }))
}

export async function GET(_request: Request, { params }: { params: { card: string[] } }): Promise<Response> {
  const card = cardAt(params.card ?? [])
  if (!card) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } })
  return cardResponse(card)
}
