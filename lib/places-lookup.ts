import 'server-only'
import { COUNTRY_CODE } from './region'
import { EAST, NORTH, SOUTH, WEST } from './nassau-map'
import type { GooglePlace } from '@/lib/unlisted-place-server'

/** Google's region code for this site's country (lowercase). */
const REGION = COUNTRY_CODE.toLowerCase()

/**
 * Google Places API (New), for the guest whose hotel is not on the rate card:
 * suggestions while they type (Autocomplete) and, for the one they pick,
 * where it is (Place Details). Both belong to one session token, so Google
 * bills the session, not each keystroke.
 *
 * SERVER ONLY, like lib/google-places.ts: GOOGLE_PLACES_API_KEY never reaches
 * the browser. With no key, or on any failure, every call answers
 * `{ error }` and the page offers the hand-priced request instead; nothing
 * here can stop a guest booking a hotel from the list.
 *
 * The Bahamas only (`includedRegionCodes`), in English, with Nassau's own places
 * first (`locationBias`): a villa's name is often one another island uses too.
 * Nothing is cached: a
 * place's coordinates go into the quote's signature (lib/unlisted-place-server)
 * and live no longer than Google's terms allow.
 */

const AUTOCOMPLETE_URL = 'https://places.googleapis.com/v1/places:autocomplete'
const DETAILS_URL = 'https://places.googleapis.com/v1/places/'
const DETAILS_FIELDS = 'id,displayName,formattedAddress,location,addressComponents'
const TIMEOUT_MS = 4000
/** New Providence and Paradise Island, the box the area map draws (lib/nassau-map): where a search looks first. */
const NEAR = { rectangle: { low: { latitude: SOUTH, longitude: WEST }, high: { latitude: NORTH, longitude: EAST } } }

export const SESSION_TOKEN = /^[A-Za-z0-9_-]{8,36}$/
export const GOOGLE_PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/

export interface PlaceSuggestion {
  placeId: string
  /** "Villa Serenity" */
  main: string
  /** "West Bay Street, Nassau, The Bahamas" */
  secondary: string
}

type Fetch = typeof fetch
export type LookupError = { error: 'unconfigured' | 'unavailable' }

export function placesKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const k = env.GOOGLE_PLACES_API_KEY
  return k && k.trim() ? k.trim() : null
}

async function timed(fetchImpl: Fetch, url: string, init: RequestInit): Promise<Response | null> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    return await fetchImpl(url, { ...init, signal: ctl.signal, cache: 'no-store' })
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Up to five places in the country for what the guest has typed, those near Nassau first. */
export async function suggestPlaces(
  input: string,
  sessionToken: string,
  opts: { fetchImpl?: Fetch; env?: NodeJS.ProcessEnv } = {},
): Promise<{ suggestions: PlaceSuggestion[] } | LookupError> {
  const key = placesKey(opts.env)
  if (!key) return { error: 'unconfigured' }
  const res = await timed(opts.fetchImpl ?? fetch, AUTOCOMPLETE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
    body: JSON.stringify({ input, sessionToken, includedRegionCodes: [REGION], regionCode: REGION, languageCode: 'en', locationBias: NEAR }),
  })
  if (!res || !res.ok) {
    console.warn('[places] autocomplete failed', res?.status ?? 'no answer')
    return { error: 'unavailable' }
  }
  const data = (await res.json().catch(() => null)) as { suggestions?: unknown[] } | null
  const suggestions: PlaceSuggestion[] = []
  for (const s of Array.isArray(data?.suggestions) ? data!.suggestions : []) {
    const p = (s as { placePrediction?: Record<string, unknown> })?.placePrediction
    if (!p) continue
    const placeId = typeof p.placeId === 'string' ? p.placeId : ''
    const fmt = p.structuredFormat as { mainText?: { text?: unknown }; secondaryText?: { text?: unknown } } | undefined
    const main = text(fmt?.mainText?.text, 100) || text((p.text as { text?: unknown } | undefined)?.text, 100)
    if (!GOOGLE_PLACE_ID.test(placeId) || !main) continue
    suggestions.push({ placeId, main, secondary: text(fmt?.secondaryText?.text, 160) })
    if (suggestions.length === 5) break
  }
  return { suggestions }
}

/** Where the picked place is. `outside` when Google places it in another country. */
export async function lookupPlace(
  placeId: string,
  sessionToken: string | null,
  opts: { fetchImpl?: Fetch; env?: NodeJS.ProcessEnv } = {},
): Promise<{ place: GooglePlace } | { outside: true } | LookupError> {
  const key = placesKey(opts.env)
  if (!key) return { error: 'unconfigured' }
  const qs = new URLSearchParams({ languageCode: 'en', regionCode: REGION })
  // The token closes the guest's typing session, which makes the suggestions free.
  if (sessionToken) qs.set('sessionToken', sessionToken)
  const res = await timed(opts.fetchImpl ?? fetch, `${DETAILS_URL}${encodeURIComponent(placeId)}?${qs}`, {
    method: 'GET',
    headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': DETAILS_FIELDS },
  })
  if (!res || !res.ok) {
    console.warn('[places] details failed', res?.status ?? 'no answer')
    return { error: 'unavailable' }
  }
  const d = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const loc = d?.location as { latitude?: unknown; longitude?: unknown } | undefined
  const lat = typeof loc?.latitude === 'number' ? loc.latitude : NaN
  const lng = typeof loc?.longitude === 'number' ? loc.longitude : NaN
  const id = typeof d?.id === 'string' ? d.id : ''
  if (!GOOGLE_PLACE_ID.test(id) || !Number.isFinite(lat) || !Number.isFinite(lng)) return { error: 'unavailable' }
  const comps = Array.isArray(d?.addressComponents) ? (d!.addressComponents as Array<{ types?: unknown; shortText?: unknown }>) : []
  const country = comps.find((c) => Array.isArray(c.types) && c.types.includes('country'))
  if (country && country.shortText !== COUNTRY_CODE) return { outside: true }
  return {
    place: {
      id,
      name: text((d?.displayName as { text?: unknown } | undefined)?.text, 100),
      address: text(d?.formattedAddress, 200),
      lat,
      lng,
    },
  }
}
