/**
 * A tour's offer as structured data, shared by its own page (app/experience/[slug]) and the business's catalog on every
 * page (lib/organization-ld), so both say the same of what a price buys: one price for the group up to its size, or a
 * price per person, and what each guest after the group adds. A bare group price is read as a price per person.
 */
import type { Experience } from './experiences'
import { extraTourGuestSentence, minGuestsLine, pickupPhrase, tourPriceFacts } from './tour-facts'

/**
 * The tour's offer as structured data, from the price rule (lib/tour-facts tourPriceFacts, zonePrices underneath):
 * what the figure buys (per person, or one price for the group) and how many it is for, from the smallest party the
 * tour takes. Published as a bare number, a group price reads as a price per person to a shopping surface or an
 * answer engine, which then quotes a family four times it. A tour sold from more than one pickup area is an
 * AggregateOffer over its areas' prices. A paused tour (lib/tour-pause) has none: nothing is on sale.
 */
export function tourOffer(exp: Experience, url: string) {
  const p = exp.pricing
  const price = tourPriceFacts(exp)
  const flatGroup = p.mode === 'group' && !p.perPersonAddon
  const min = exp.minGuests && exp.minGuests > 1 ? exp.minGuests : 1
  const minLine = minGuestsLine(exp)
  const unit = flatGroup
    ? {
        referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'C62', unitText: 'group' },
        // The price covers the group up to tierMax (eligibleQuantity), and each guest after that adds a set amount:
        // said here, so a model never reads the group's size as the most the tour takes.
        description: `One price for the group, up to ${p.tierMax} people, with ${pickupPhrase(exp)}.${extraTourGuestSentence(exp) ? ` ${extraTourGuestSentence(exp)}` : ''}`,
      }
    : {
        referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'IE', unitText: 'person' },
        description: `Price per person, with ${pickupPhrase(exp)}.${minLine ? ` ${minLine}` : ''}`,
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
