import { homeCard, OG_HEIGHT, OG_WIDTH } from '@/lib/og/card-data'
import { cardContentType, renderCardDetailed } from '@/lib/og/render'

/**
 * The site's share card by file convention, at /opengraph-image: the same card as /og/home (lib/og/card-data
 * homeCard, drawn by lib/og/render), for anything that still asks for this address and for the few pages that set no
 * Open Graph of their own (sign-in, checkout). Every page that goes through lib/page-metadata names its own card, or
 * the home card at /og/home, whose address carries a version token: Next's own token here is a hash of this file
 * alone, so it would not change when the card's words or photo do.
 *
 * Node, not the edge: the card reads its fonts and photos from the project (lib/og/type, lib/og/render). Drawn at
 * build time; until Dec 12 2026 this file loaded no font, so its bold came out as the renderer's default regular face.
 */
export const runtime = 'nodejs'
export const alt = homeCard().alt
export const size = { width: OG_WIDTH, height: OG_HEIGHT }
// A JPEG: the home card carries a photo (lib/og/render cardFormat).
export const contentType = cardContentType(homeCard())

export default async function Image(): Promise<Response> {
  const { image, type } = await renderCardDetailed(homeCard())
  return new Response(new Uint8Array(image), { headers: { 'Content-Type': type } })
}
