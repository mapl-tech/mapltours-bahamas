import { describe, test, expect, vi } from 'vitest'
import type { PlaceOnRide } from '@/lib/unlisted-place'

/**
 * A guest's own place on a ride line (lib/transfers-cart, lib/unlisted-place):
 * the cart never keeps a line as a ride to the hotel when the guest meant
 * their villa. A place not priced as the line's hotel is refused, a changed
 * hotel drops the place, and a saved place that does not look right drops the
 * whole line on reload.
 */
const KEY = 'mapl-transfers-cart'
const PLACE: PlaceOnRide = {
  id: 'ChIJvillaPlaceId001', name: 'Villa Serenity', address: 'West Bay Street, Nassau', label: 'Villa Serenity, West Bay Street, Nassau',
  hotelId: 'breezes-bahamas', hotelName: 'Breezes Resort & Spa Bahamas', distanceM: 330, token: 'payload.mac',
}

function installStorage(seed: string | null) {
  const store = new Map<string, string>()
  if (seed) store.set(KEY, seed)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  }
}

async function loadStoreWith(seed: string | null) {
  vi.resetModules()
  installStorage(seed)
  const { useTransfersCart } = await import('../../lib/transfers-cart')
  await useTransfersCart.persist.rehydrate()
  return useTransfersCart
}

const saved = (line: Record<string, unknown>) => JSON.stringify({
  state: { items: [{ id: 'xfer-breezes-bahamas-one_way', destinationName: 'x', parish: 'Nassau', zone: 'NAS:cable-beach', zoneLabel: 'x', zoneDuration: 'x', fromAirport: true, tripType: 'one_way', passengers: 2, priceUsd: 1, destinationId: 'breezes-bahamas', ...line }] },
  version: 7,
})

describe('adding a ride with a place', () => {
  test('a place priced as the quote hotel rides along; the fare is the hotel fare', async () => {
    const store = await loadStoreWith(null)
    const { buildQuote } = await import('../../lib/airport-transfers')
    const quote = buildQuote('breezes-bahamas', 'one_way', 2)!
    store.getState().addQuote(quote, { fromAirport: true, place: PLACE })
    const item = store.getState().items[0]
    expect(item.place).toEqual(PLACE)
    expect(item.priceUsd).toBe(quote.priceUsd)
    expect(item.destinationId).toBe('breezes-bahamas')
  })

  test('a place priced as another hotel is refused outright: nothing is added, the old line stays', async () => {
    const store = await loadStoreWith(null)
    const { buildQuote } = await import('../../lib/airport-transfers')
    store.getState().addQuote(buildQuote('atlantis-the-royal', 'round_trip', 2)!)
    // Even another hotel on Cable Beach, at the same fare.
    store.getState().addQuote(buildQuote('grand-hyatt-baha-mar', 'one_way', 2)!, { place: PLACE })
    // Or the area's own "Other hotel or villa" row.
    store.getState().addQuote(buildQuote('cable-beach-other', 'one_way', 2)!, { place: PLACE })
    expect(store.getState().items).toHaveLength(1)
    expect(store.getState().items[0].destinationId).toBe('atlantis-the-royal')
    expect(store.getState().items[0].place).toBeUndefined()
  })
})

describe('changing the ride', () => {
  test('party size, trip type and direction keep the place; another hotel drops it', async () => {
    const store = await loadStoreWith(null)
    const { buildQuote, getTransferPrice } = await import('../../lib/airport-transfers')
    store.getState().addQuote(buildQuote('breezes-bahamas', 'one_way', 2)!, { place: PLACE })
    const id = store.getState().items[0].id
    store.getState().reviseItem(id, { passengers: 5 })
    let item = store.getState().items[0]
    expect(item.place).toEqual(PLACE)
    expect(item.priceUsd).toBe(getTransferPrice('breezes-bahamas', 'one_way', 5))
    store.getState().reviseItem(item.id, { tripType: 'round_trip' })
    item = store.getState().items[0]
    expect(item.place).toEqual(PLACE)
    store.getState().reviseItem(item.id, { destinationId: 'grand-hyatt-baha-mar' })
    item = store.getState().items[0]
    expect(item.destinationId).toBe('grand-hyatt-baha-mar')
    expect(item.place).toBeUndefined()

    store.getState().addQuote(buildQuote('breezes-bahamas', 'one_way', 2)!, { place: PLACE })
    store.getState().reviseItem(store.getState().items[0].id, { destinationId: 'atlantis-the-royal' })
    item = store.getState().items[0]
    expect(item.destinationId).toBe('atlantis-the-royal')
    expect(item.place).toBeUndefined()
  })
})

describe('a saved cart on reload', () => {
  test('a well-formed place for the line survives, at the live fare', async () => {
    const store = await loadStoreWith(saved({ place: PLACE }))
    const { getTransferPrice } = await import('../../lib/airport-transfers')
    const item = store.getState().items[0]
    expect(item.place).toEqual(PLACE)
    expect(item.priceUsd).toBe(getTransferPrice('breezes-bahamas', 'one_way', 2))
  })

  test('a place that does not look right, or names another hotel, drops the whole line (never a ride to the hotel)', async () => {
    for (const bad of [{ ...PLACE, hotelId: 'atlantis-the-royal' }, { ...PLACE, hotelId: 'grand-hyatt-baha-mar' }, { ...PLACE, token: '' }, { ...PLACE, distanceM: 9000 }, 'Villa Serenity', null]) {
      const store = await loadStoreWith(saved({ place: bad }))
      expect(store.getState().items, JSON.stringify(bad)).toEqual([])
    }
  })

  test('a line without a place is untouched by any of this', async () => {
    const store = await loadStoreWith(saved({}))
    expect(store.getState().items).toHaveLength(1)
    expect(store.getState().items[0]).not.toHaveProperty('place')
  })
})
