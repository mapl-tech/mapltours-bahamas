'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Search } from 'lucide-react'
import {
  INCLUDED_WORDS,
  MAX_TRANSFER_PASSENGERS,
  ZONES,
  extraGuestWords,
  getTransferPrice,
  reopensAhead,
  groupDestinationsByZone,
  searchDestinations,
  type TransferDestination,
  type TransferTripType,
  type TransferZone,
} from '@/lib/airport-transfers'
import { AIRPORTS, AIRPORT_CODES, MANY_AIRPORTS, type AirportCode } from '@/lib/airports'
import { partyFares } from '@/lib/transfer-areas'
import Arrow from '@/components/ui/Arrow'

/**
 * Every fare, per hotel and party size, as one compact fare finder.
 *
 * The fares are published here so Google, AI assistants and anyone
 * comparing on a phone can read them, and so the checkout price can never
 * drift from what is advertised: every number comes from getTransferPrice,
 * the function the checkout prices with.
 *
 * Shape: a row of area tabs ("from" price on each; a row of airports above them
 * if there is ever a second), a search box over every area, and one panel: the
 * area's price for each party size, then its hotels, three columns on desktop,
 * one on a phone, twelve rows before "Show all". Every hotel name and price is a
 * button that fills the quote card. Every area's panel is in the HTML (hidden
 * until chosen) so the fares stay crawlable.
 *
 * It is the page's one fare section. It opens on the area of the quote card's
 * hotel, else the area with the most hotels, and follows the card.
 */

const ROWS_BEFORE_MORE = 12
/** Hotels a phone shows before "Show all" (the .fare-row rule in globals.css). */
const PHONE_ROWS = 8
/** An area's "Other hotel or villa" row: the way in for a place the card does not list. */
const isOther = (d: { id: string }) => d.id.endsWith('-other')

export default function FareTables({ onPick, airport: quoteAirport, area: quoteArea }: {
  onPick: (destinationId: string, tripType: TransferTripType) => void
  /** The quote card's airport: the rate card opens on it and follows it. */
  airport?: AirportCode
  /** The area of the quote card's hotel, if one is chosen: the rate card opens on it and follows it. */
  area?: TransferZone
}) {
  // Open hotels first, cheapest first, so the fare the tab promises is on the first screen and a phone's eight rows
  // are not closed resorts.
  // The "Other hotel or villa" row closes each area and is never folded away: it is the row the guest whose place is
  // not listed needs.
  const groups = useMemo(() => groupDestinationsByZone().map((g) => ({
    ...g,
    items: [...g.items].sort((a, b) => {
      const oa = isOther(a) ? 1 : 0, ob = isOther(b) ? 1 : 0
      if (oa !== ob) return oa - ob
      const ca = reopensAhead(a.reopens) ? 1 : 0, cb = reopensAhead(b.reopens) ? 1 : 0
      if (ca !== cb) return ca - cb
      const pa = getTransferPrice(a.id, 'one_way') ?? Infinity, pb = getTransferPrice(b.id, 'one_way') ?? Infinity
      if (pa !== pb) return pa - pb
      return a.name.localeCompare(b.name)
    }),
  })), [])
  // The area an airport opens on: the one with the most hotels, so the card never opens looking empty.
  const fullestArea = (code: AirportCode): TransferZone => groups
    .filter((g) => g.zone.airport === code)
    .reduce<{ code: TransferZone; n: number } | null>((best, g) => (!best || g.items.length > best.n ? { code: g.zone.code, n: g.items.length } : best), null)?.code ?? ''
  // The quote card's hotel's area when it is on this airport, else the airport's fullest.
  const areaFor = (code: AirportCode): TransferZone => (quoteArea && quoteArea.startsWith(`${code}:`) ? quoteArea : fullestArea(code))
  // The quote card's airport, else the first in lib/airports.
  const startAirport = quoteAirport ?? AIRPORT_CODES[0]
  const [airport, setAirport] = useState<AirportCode>(startAirport)
  const [zone, setZone] = useState<TransferZone>(() => areaFor(startAirport))
  const chooseAirport = (code: AirportCode) => {
    setAirport(code)
    setZone(areaFor(code))
  }
  // Follow the quote card: its airport, and its hotel's area once one is chosen. Not when it only catches up with
  // this card: a hotel tapped here moves the quote card to this card's airport and area, and resetting the tabs then
  // would lose the guest's place.
  const shown = useRef({ airport, zone })
  shown.current = { airport, zone }
  useEffect(() => {
    if (!quoteAirport) return
    if (quoteAirport !== shown.current.airport) { chooseAirport(quoteAirport); return }
    if (quoteArea && quoteArea.startsWith(`${quoteAirport}:`) && quoteArea !== shown.current.zone) setZone(quoteArea)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteAirport, quoteArea])
  // A zone code ("NAS:cable-beach") as a DOM id ("NAS-cable-beach").
  const domId = (code: string) => code.replace(':', '-')
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState<Record<string, boolean>>({})

  // A link to #fares-<zone> opens that area. The id sits on the tab, so the
  // browser scrolls to a visible element, and this selects it.
  useEffect(() => {
    const fromHash = () => {
      const m = /^#fares-([A-Z]{3})-([a-z0-9-]+)$/.exec(window.location.hash)
      const code = m ? `${m[1]}:${m[2]}` : ''
      if (m && groups.some((g) => g.zone.code === code)) { setAirport(m[1] as AirportCode); setZone(code); setQuery('') }
    }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [groups])

  const q = query.trim()
  const matches = useMemo(() => (q ? searchDestinations(q, 60).filter((d) => !d.id.endsWith('-other')) : []), [q])

  return (
    <section aria-labelledby="every-fare" className="fare-section">
      <div className="container" style={{ maxWidth: 1180 }}>
        <div className="fare-head">
          <div>
            <p className="fare-eyebrow">Fixed fares · in US dollars</p>
            <h2 id="every-fare" className="fare-h2">Find your hotel&rsquo;s fare.</h2>
            <p className="fare-intro">
              One fare for {INCLUDED_WORDS} in a private car or van, from {AIRPORTS[airport].short} to your door, with nothing added at checkout. Each extra guest adds {extraGuestWords('one_way')} one way, up to {MAX_TRANSFER_PASSENGERS} of you. Tap a hotel to book it.
            </p>
          </div>
          <label className="fare-search">
            <Search size={17} aria-hidden className="fare-search-icon" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find your hotel or villa"
              aria-label="Find your hotel or villa in the rate card"
              autoComplete="off"
              enterKeyHint="search"
            />
          </label>
        </div>

        {q ? (
          <div className="fare-panel" role="region" aria-label={`Fares matching ${q}`}>
            <p className="fare-panel-meta" aria-live="polite">
              {matches.length === 0
                ? 'No hotel by that name. Try the area, or type it into the quote card above and we will price it by area.'
                : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'} · one-way and round-trip fares for ${INCLUDED_WORDS}`}
            </p>
            <FareRows items={matches} onPick={onPick} limit={ROWS_BEFORE_MORE * 2} />
          </div>
        ) : (
          <>
            {MANY_AIRPORTS && <div className="xfer-airport-tabs" role="group" aria-label="Fares from">
              {AIRPORT_CODES.map((code) => (
                <button key={code} type="button" className="xfer-airport-tab" aria-pressed={airport === code} onClick={() => chooseAirport(code)}>
                  <span className="xfer-airport-tab-code">{code}</span>
                  <span className="xfer-airport-tab-city">{AIRPORTS[code].city}</span>
                </button>
              ))}
            </div>}
            <div className="fare-tabs" role="tablist" aria-label={`Areas served from ${AIRPORTS[airport].short}`}>
              {groups.filter((g) => g.zone.airport === airport).map(({ zone: z, items }, idx, shown) => {
                const from = Math.min(...items.map((d) => getTransferPrice(d.id, 'one_way') ?? Infinity))
                const active = z.code === zone
                return (
                  <button
                    key={z.code}
                    id={`fares-${domId(z.code)}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`fares-panel-${domId(z.code)}`}
                    tabIndex={active ? 0 : -1}
                    className={`fare-tab${active ? ' is-active' : ''}`}
                    onClick={() => setZone(z.code)}
                    // One Tab stop for the row; arrows move between areas.
                    onKeyDown={(e) => {
                      const codes = shown.map((g) => g.zone.code)
                      let next = -1
                      if (e.key === 'ArrowRight') next = (idx + 1) % codes.length
                      else if (e.key === 'ArrowLeft') next = (idx - 1 + codes.length) % codes.length
                      else if (e.key === 'Home') next = 0
                      else if (e.key === 'End') next = codes.length - 1
                      if (next < 0) return
                      e.preventDefault()
                      setZone(codes[next])
                      document.getElementById(`fares-${domId(codes[next])}`)?.focus()
                    }}
                  >
                    <span className="fare-tab-name">{z.label}</span>
                    <span className="fare-tab-from">{Number.isFinite(from) ? `from $${from}` : 'on request'}</span>
                  </button>
                )
              })}
            </div>

            {groups.map(({ zone: z, items }) => {
              const active = z.code === zone
              const ow = items.map((d) => getTransferPrice(d.id, 'one_way')).filter((n): n is number => n != null)
              const rt = items.map((d) => getTransferPrice(d.id, 'round_trip')).filter((n): n is number => n != null)
              const range = (xs: number[]) => (xs.length ? (Math.min(...xs) === Math.max(...xs) ? `$${xs[0]}` : `$${Math.min(...xs)} to $${Math.max(...xs)}`) : 'on request')
              const all = !!showAll[z.code]
              // Hotels, not rows: the meta line and the button agree ("17 hotels", "Show all 17 hotels").
              const hotels = items.filter((d) => !isOther(d)).length
              return (
                <div
                  key={z.code}
                  id={`fares-panel-${domId(z.code)}`}
                  role="tabpanel"
                  aria-labelledby={`fares-${domId(z.code)}`}
                  className={`fare-panel${all ? ' is-all' : ''}`}
                  hidden={!active}
                >
                  <p className="fare-panel-meta">
                    {/* The area's name is on its tab, just above, and names this panel to a screen reader. An area that
                        is one place (the cruise port) is not counted as a hotel. */}
                    {[
                      z.duration,
                      items.length > 1 ? `${hotels} ${hotels === 1 ? 'hotel' : 'hotels'}${oneFareFor(items) ? ', one fare' : ''}` : '',
                      // The fares themselves stand in the table below while one covers the area.
                      ...(oneFareFor(items) ? [] : [`one-way ${range(ow)}`, `round-trip ${range(rt)}`]),
                    ].filter(Boolean).join(' · ')}
                  </p>
                  <PartyFares id={items[0].id} area={z.label} />
                  <FareRows items={items} onPick={onPick} limit={all ? Infinity : ROWS_BEFORE_MORE} plain={oneFareFor(items)} />
                  {/* Wherever hotels are folded away: past eight on a phone, past twelve wider (a phone-only button between). */}
                  {hotels > PHONE_ROWS && (
                    <button
                      type="button"
                      className={`fare-more${hotels <= ROWS_BEFORE_MORE ? ' fare-more--phone' : ''}`}
                      aria-expanded={all}
                      onClick={() => setShowAll((s) => ({ ...s, [z.code]: !all }))}
                    >
                      {all ? 'Show fewer' : `Show all ${hotels} hotels`}
                    </button>
                  )}
                </div>
              )
            })}
          </>
        )}
        <p className="fare-foot">
          Somewhere farther afield, or a group of eight or more? <Link href="/contact">Request a custom quote</Link>. We reply within 24 hours.
        </p>
      </div>
    </section>
  )
}

/**
 * The area's price for each party size, one way and round trip, the same for every hotel in it (lib/transfer-areas
 * partyFares, the checkout's own rule): the answer to "what do the five of us pay", which the rows below, all for the
 * fare's own party, cannot give.
 */
function PartyFares({ id, area }: { id: string; area: string }) {
  const rows = partyFares(id)
  return (
    <table className="fare-party">
      <caption>{`Your price to ${area} by party size`}</caption>
      <thead>
        <tr>
          <th scope="col">Guests</th>
          {rows.map((r) => <th key={r.guests} scope="col">{r.guests.replace(/ guests?$/, '').replace(' or ', '–')}</th>)}
        </tr>
      </thead>
      <tbody>
        <tr><th scope="row">One way</th>{rows.map((r) => <td key={r.guests}>${r.oneWay}</td>)}</tr>
        <tr><th scope="row">Round trip</th>{rows.map((r) => <td key={r.guests}>${r.roundTrip}</td>)}</tr>
      </tbody>
    </table>
  )
}

/** True while one fare, one way and round trip, covers every row: its price is then said once, in the table above them. */
const oneFareFor = (items: TransferDestination[]) =>
  new Set(items.map((d) => `${getTransferPrice(d.id, 'one_way')}/${getTransferPrice(d.id, 'round_trip')}`)).size === 1

function FareRows({ items, onPick, limit, plain = false }: {
  items: TransferDestination[]
  onPick: (destinationId: string, tripType: TransferTripType) => void
  limit: number
  /** Names only: the fare is the same for all of them and stands above. */
  plain?: boolean
}) {
  if (plain) {
    return (
      <ul className="fare-rows fare-rows--plain">
        {items.map((d, i) => (
          <li key={d.id} className={isOther(d) ? 'fare-row fare-row--other' : 'fare-row'} hidden={i >= limit && !isOther(d)}>
            <button type="button" className="fare-pick-plain" onClick={() => onPick(d.id, 'round_trip')}>
              <span>{isOther(d) ? 'Any other hotel or villa' : d.name}{reopensAhead(d.reopens) ? ` (reopening ${reopensAhead(d.reopens)})` : ''}</span>
              <Arrow />
            </button>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <ul className="fare-rows">
      {items.map((d, i) => {
        const ow = getTransferPrice(d.id, 'one_way')
        const rt = getTransferPrice(d.id, 'round_trip')
        // A name in parentheses, or after a last comma, becomes the second line: "Atlantis, The Coral" keeps its own.
        const paren = /\s*\(([^)]+)\)\s*$/.exec(d.name)
        const base = paren ? d.name.slice(0, paren.index) : d.name
        const short = base
        const sub = [reopensAhead(d.reopens) ? `reopening ${reopensAhead(d.reopens)}` : '', paren?.[1], ZONES[d.zone].label, MANY_AIRPORTS ? `from ${d.airport}` : ''].filter(Boolean).join(' · ')
        return (
          <li key={d.id} className={isOther(d) ? 'fare-row fare-row--other' : 'fare-row'} hidden={i >= limit && !isOther(d)}>
            {/* Out of the Tab order: it does what the row's round-trip button does, and three stops a row made the
                fare card over forty Tab stops in the middle of the page. A tap or a screen reader still reaches it. */}
            <button type="button" className="fare-pick fare-pick-name" tabIndex={-1} onClick={() => onPick(d.id, 'round_trip')} aria-label={`Book a transfer to ${d.name}`}>
              <span className="fare-row-name">{short}</span>
              <span className="fare-row-sub">{sub}</span>
            </button>
            {ow != null ? (
              <button type="button" className="fare-pick fare-pick-price" onClick={() => onPick(d.id, 'one_way')} aria-label={`One way to ${d.name}, $${ow}`}>
                <span className="fare-price-label">one-way</span>${ow}
              </button>
            ) : <span className="fare-price-na">ask</span>}
            {rt != null ? (
              <button type="button" className="fare-pick fare-pick-price is-rt" onClick={() => onPick(d.id, 'round_trip')} aria-label={`Round trip to ${d.name}, $${rt}`}>
                <span className="fare-price-label">round-trip</span>${rt}
              </button>
            ) : <span className="fare-price-na">ask</span>}
          </li>
        )
      })}
    </ul>
  )
}
