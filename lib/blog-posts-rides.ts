/**
 * The journal's four ride guides: what a ride from Nassau airport costs, and the airport to Atlantis, to Baha Mar and
 * to the cruise port. Every fare of ours is read from the card and every taxi fare from the law's own table
 * (lib/blog-prices); the links, names and rules they share are in lib/blog-words. A sentence that depends on the card
 * is worked out from it, so it changes or goes when the card does.
 */
import type { BlogPost } from './blog-types'
import { blogRide, blogRideCheapest, blogRideExtra, overTaxi, taxiBetween, taxiFromAirport, TAXI, usd } from './blog-prices'
import { INCLUDED_PASSENGERS, MAX_TRANSFER_PASSENGERS, zonePickupLeadMin } from './airport-transfers'
import { AIRPORT_TIME_MIN } from './booking-window'
import {
  AREAS, AT_ARRIVALS, AT_ARRIVALS_SHORT, BAGS, BIGGER_PARTY, EACH_EXTRA, OTHER_HOTEL, PAY_AND_CANCEL, SOURCE, THREE_HOURS, TWO, VEHICLE,
  areaLink, areaWords, bookAhead, cap, guide, hotelLink, hotelsIn, lead, leadsFromEveryArea, listAnd, longestDrive, minutes, minutesShort,
  sameFareThere, sources, zone,
} from './blog-words'

/* ------------------------------------------------------------------------------------------------------------------ */
/* Our fare beside the legal taxi fare                                                                                 */
/* ------------------------------------------------------------------------------------------------------------------ */

const gap = (area: string) => ({ area: areaWords(area), by: Math.round(overTaxi(area)) })
/** "$15 less than our ride", "the same price as our ride": the legal taxi fare for two beside ours, to one area. */
function taxiBesideOurs(area: string): string {
  const { by } = gap(area)
  return by === 0 ? 'the same price as our ride' : `$${Math.abs(by)} ${by > 0 ? 'less' : 'more'} than our ride`
}

/** The whole card beside the taxi table in one sentence, whichever way the two lean. */
function gapEverywhere(): string {
  const all = AREAS.map(gap)
  const most = all.filter((g) => g.by > 0).sort((a, b) => b.by - a.by)[0]
  const under = all.filter((g) => g.by < 0)
  const parts = [
    most ? `ours is at most $${most.by} more than the legal taxi fare (to ${most.area})` : 'ours is never more than the legal taxi fare',
    under.length ? `${under.length === 1 ? `$${-under[0].by} less` : 'less'} to ${listAnd(under.map((g) => g.area))}` : '',
  ].filter(Boolean)
  return `For two people, ${parts.join(', and ')}.`
}

/** "The fare is the same to every hotel in an area" only while that is so. */
const SAME_IN_AN_AREA = AREAS.every((a) => sameFareThere(a)) ? ', and it is the same to every hotel in an area' : ''

const PARTIES = Array.from({ length: MAX_TRANSFER_PASSENGERS - INCLUDED_PASSENGERS + 1 }, (_, i) => INCLUDED_PASSENGERS + i)

const CAR_SEATS = 'Traveling with a baby or young children? Tell us each child\'s age and weight at checkout and we will confirm by email, before the ride, whether your driver can bring the right seat.'
const BAGS_LINE = `Two carry-on pieces each are included; your driver charges ${BAGS.extra} for each piece beyond that and ${BAGS.golf} for a golf bag, paid on the day.`
const TIP = 'A tip is up to you. Around 15% is usual in Nassau, in a taxi or with us.'

/* ------------------------------------------------------------------------------------------------------------------ */
/* What a ride costs                                                                                                   */
/* ------------------------------------------------------------------------------------------------------------------ */

const FARES = guide('fares', {
  slug: 'nassau-airport-transfer-prices',
  title: 'What a ride from Nassau airport costs, area by area',
  seoTitle: 'Nassau Airport Transfer Prices and Taxi Fares by Area',
  excerpt: `A private ride from Nassau airport starts at ${blogRideCheapest()} one way for ${TWO}. Every area and every party size, with the government's taxi fare beside it.`,
  featured: true,
  relatedSlugs: ['nassau-airport-to-atlantis-paradise-island', 'nassau-airport-to-baha-mar-cable-beach', 'getting-around-nassau'],
  body: [
    { type: 'p', text: `A private ride from Nassau airport (NAS) costs ${blogRide('cable-beach')} one way to Cable Beach and Baha Mar, ${blogRide('downtown')} to Downtown Nassau, ${blogRide('cruise-port')} to the cruise port and ${blogRide('paradise-island')} to Paradise Island and Atlantis, for ${TWO}. ${EACH_EXTRA} The bridge toll is in the fare.` },
    { type: 'p', text: 'Below is every area and every party size, with the government\'s taxi fare beside ours, so you can choose with both numbers in front of you.' },
    { type: 'h2', text: 'What does a ride from Nassau airport cost?' },
    {
      type: 'table',
      caption: `Private rides from Nassau airport, for ${TWO}`,
      head: ['Where you are staying', 'One way', 'Round trip', 'Drive'],
      rows: AREAS.map((a) => [areaLink(a, cap(areaWords(a).replace(/^the /, ''))), blogRide(a), blogRide(a, 'round_trip'), minutesShort(a)]),
    },
    { type: 'p', text: `The fare is for your party in a vehicle of its own, not per person${SAME_IN_AN_AREA}. A round trip is priced as two rides, there and back. ${OTHER_HOTEL}` },
    { type: 'h2', text: 'What do three, five or seven of you pay?' },
    {
      type: 'table',
      caption: 'One-way fares from Nassau airport by party size',
      head: ['Area', ...PARTIES.map((n) => (n === INCLUDED_PASSENGERS ? '1 or 2' : String(n)))],
      rows: AREAS.map((a) => [cap(areaWords(a).replace(/^the /, '')), ...PARTIES.map((n) => blogRide(a, 'one_way', n))]),
    },
    { type: 'p', text: `Children under three travel free, so leave them out of the count. ${BIGGER_PARTY}` },
    { type: 'h2', text: 'How does that compare with a taxi?' },
    { type: 'p', text: 'Nassau\'s taxis have no meters. The government sets the most a driver may charge between zones, for two passengers, and the airport lists the fares by zone on its own site. They last went up in March 2024, and in October 2026 the drivers\' union asked for another rise, so look again before you fly.' },
    {
      type: 'table',
      caption: 'The legal taxi fare from the airport, beside ours',
      head: ['Area', 'Taxi for 2', 'Ours for 2', 'Taxi for 4', 'Ours for 4'],
      rows: AREAS.map((a) => [cap(areaWords(a).replace(/^the /, '')), usd(taxiFromAirport(a)), blogRide(a), usd(taxiFromAirport(a, 4)), blogRide(a, 'one_way', 4)]),
    },
    { type: 'p', text: `${gapEverywhere()} The Paradise Island taxi fares above include the ${usd(TAXI.bridgeToll)} bridge toll, which the driver adds. Expect a little rounding, too: the airport's page has Paradise Island at US$45 before the toll, and US$5 for each extra passenger.` },
    { type: 'h2', text: 'What is extra, and what is not?' },
    {
      type: 'table',
      caption: 'What changes the price, in a taxi and with us',
      head: ['What', 'Taxi, by law', 'Our ride'],
      rows: [
        ['Each person after two', usd(TAXI.extraPassenger), blogRideExtra()],
        ['A child under three', 'Free', 'Free'],
        ['The Paradise Island toll', `${usd(TAXI.bridgeToll)}, added`, 'Included'],
        ['A bag past two each', usd(TAXI.extraBag), BAGS.extra],
        ['A golf bag', usd(TAXI.largeBag), BAGS.golf],
        ['When you pay', 'At the end of the ride', 'Online, when you book'],
        ['How you pay', 'Cash; some take cards', 'Card, with a receipt'],
      ],
    },
    { type: 'h2', text: 'Which one suits you?' },
    { type: 'p', text: 'A taxi is a good choice when there are two of you with ordinary bags and you like to keep your plans loose. Taxis wait outside the US, international and domestic terminals, nothing has to be booked, and the drivers are licensed and know the island. Agree on the fare before you set off.' },
    { type: 'p', text: 'Book with us when you want it settled before you fly: a fixed fare, paid online, your driver waiting at arrivals with your name, your flight followed if it runs late, and no line to stand in. It is the same road, with the same kind of licensed driver. What you pay for is having it all arranged.' },
    { type: 'h2', text: 'What does our fare cover?' },
    { type: 'p', text: `${VEHICLE} ${BAGS_LINE} ${CAR_SEATS}` },
    { type: 'p', text: AT_ARRIVALS },
    { type: 'h2', text: 'What time should you leave for your flight home?' },
    { type: 'p', text: `${THREE_HOURS} So checkout suggests a pickup ${leadsFromEveryArea()}. You can change it.` },
    { type: 'h2', text: 'How do you book, pay and cancel?' },
    { type: 'p', text: `Choose your hotel on [our rides page](/transfers) and the fare for your own party is there before you type a name. ${PAY_AND_CANCEL} ${bookAhead('hotel')}` },
    {
      type: 'faq',
      items: [
        {
          q: 'How much is a taxi from Nassau airport to Paradise Island?',
          a: `The legal fare is ${usd(TAXI.fromAirport['paradise-island'])} for two passengers, and the ${usd(TAXI.bridgeToll)} bridge toll is added: ${usd(taxiFromAirport('paradise-island'))}. Four people pay ${usd(taxiFromAirport('paradise-island', 4))}. Our private ride is ${blogRide('paradise-island')} for ${TWO} and ${blogRide('paradise-island', 'one_way', 4)} for four, with the toll included.`,
        },
        {
          q: 'Is there a bus or a shuttle from Nassau airport?',
          a: 'No bus: public buses may not operate at the airport. Some hotels arrange their own transfers. Sandals includes them in the stay, and Atlantis sells seats on a shared shuttle. Ask yours when you book the room.',
        },
        {
          q: 'Can you pay a Nassau taxi in US dollars, or by card?',
          a: 'In US dollars, yes: the Bahamian dollar is worth the same and both are taken everywhere. By card, sometimes. Not every taxi has a machine, so ask before you get in.',
        },
        {
          q: 'Do you charge more at night, or if my flight is late?',
          a: 'No. The fare is the same at any hour. We follow your flight, and if you land late your driver waits at no extra charge.',
        },
        { q: 'How much should we tip?', a: TIP },
      ],
    },
    sources(SOURCE.zoneFares, SOURCE.hourFares, SOURCE.airportTaxis, SOURCE.airportFaqs, SOURCE.airportChecklist, SOURCE.taxiUnion, SOURCE.boardAround, SOURCE.canada, SOURCE.atlantis, { label: 'Sandals Bahamas Nassau: what a stay includes', url: 'https://www.sandals.com/nassau/' }),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* Atlantis and Paradise Island                                                                                        */
/* ------------------------------------------------------------------------------------------------------------------ */

const ATLANTIS = guide('atlantis', {
  slug: 'nassau-airport-to-atlantis-paradise-island',
  title: 'Getting from Nassau airport to Atlantis and Paradise Island',
  seoTitle: 'Nassau Airport to Atlantis: Drive, Fares and Options',
  excerpt: `Atlantis is ${minutes('paradise-island')} from Nassau airport, over the Paradise Island bridge. What a private ride and a taxi cost, and which hotel name to give.`,
  relatedSlugs: ['nassau-airport-transfer-prices', 'where-to-stay-nassau', 'getting-around-nassau'],
  body: [
    { type: 'p', text: `Atlantis is ${minutes('paradise-island')} by road from Nassau airport (NAS), across the island and over the Paradise Island bridge. Our private ride is ${blogRide('paradise-island')} one way or ${blogRide('paradise-island', 'round_trip')} round trip for ${TWO}, with the bridge toll included${sameFareThere('paradise-island', ', and the fare is the same to every tower and every other hotel on [Paradise Island](/transfers/to/paradise-island)')}. ${EACH_EXTRA}` },
    { type: 'p', text: 'There are four ways to make the trip. Here they are side by side, then which hotel name to give your driver, and when to leave for the flight home.' },
    { type: 'h2', text: 'What are the ways to get to Atlantis?' },
    {
      type: 'table',
      caption: 'From Nassau airport to Atlantis, for two people',
      head: ['Way', 'One way', 'Good to know'],
      rows: [
        [hotelLink('atlantis-the-royal', 'Our private ride'), blogRide('paradise-island'), 'Fixed before you fly, toll included, your driver at arrivals with your name'],
        ['Taxi', usd(taxiFromAirport('paradise-island')), `The legal fare with the toll. ${usd(TAXI.extraPassenger)} for each extra person, no booking needed`],
        ['Atlantis transfers', 'Set by Atlantis', 'Sold as round trips: a shared shuttle, private cars, and a van that takes a wheelchair'],
        ['Rental car', 'Varies', 'You drive on the left, and valet parking at Atlantis is US$21 a day'],
      ],
    },
    { type: 'p', text: `There is no bus, because public buses may not operate at the airport. For two people the legal taxi fare is ${taxiBesideOurs('paradise-island')}, and a taxi is a fair way to go if you do not mind a line. With children, golf bags or a late flight, knowing the price and the driver beforehand is worth something too.` },
    { type: 'h2', text: 'How long is the drive, and what is the bridge toll?' },
    { type: 'p', text: `The airport is in the west of New Providence, the island Nassau stands on. Paradise Island lies across the harbor from the old town, about 14 miles from the airport by road. The tourism board gives the drive as 25 to 35 minutes; we allow up to ${longestDrive('paradise-island')}, because the road goes through the busiest part of Nassau.` },
    { type: 'p', text: `The toll to cross to Paradise Island is ${usd(TAXI.bridgeToll)} for a car, and the booth has taken cards since June 2025. People on foot cross free. With us the toll is already paid; a taxi adds it to the fare.` },
    { type: 'h2', text: 'Which hotel name should you give your driver?' },
    { type: 'p', text: 'Atlantis is five hotels, not one, and the resort runs its own free bus between them. Use the name on your reservation when you book your ride, so you are taken to the right door:' },
    {
      type: 'list',
      items: [
        `${hotelLink('atlantis-the-royal', 'The Royal')} is the middle of the resort, steps from the casino, The Dig aquarium and the Aquaventure water park.`,
        `${hotelLink('atlantis-the-coral', 'The Coral')} is the one planned around families, a short walk from the beach.`,
        `${hotelLink('atlantis-the-cove', 'The Cove')} is all suites, between two beaches, with a pool for adults only.`,
        `${hotelLink('atlantis-the-reef', 'The Reef')} has studios and suites with kitchens, on Paradise Beach.`,
        `${hotelLink('atlantis-harborside-resort', 'Harborside Resort')} is villas by the marina, with full kitchens.`,
      ],
    },
    { type: 'p', text: `The rest of the island is the same ride. ${hotelLink('comfort-suites-paradise-island')} is a five-minute walk from Atlantis, and its guests may use the water park. ${hotelsIn('paradise-island', ['riu-palace-paradise-island', 'warwick-paradise-island'])} are all-inclusive and for adults only. ${hotelLink('the-ocean-club-four-seasons')} sits in 35 acres of gardens on the long beach, and ${hotelsIn('paradise-island', ['paradise-island-beach-club', 'bay-view-suites-paradise-island', 'sunrise-beach-club'])} have villas and suites with kitchens.` },
    { type: 'h2', text: 'What happens when you land?' },
    { type: 'p', text: AT_ARRIVALS_SHORT },
    { type: 'p', text: 'Check-in at Atlantis is at 4 PM. If you land in the morning, go anyway: the resort has lounges with showers and lockers for guests whose rooms are not ready, so you can be at the pool first. They are there for you after the 11 AM check-out too, if your flight is late in the day.' },
    { type: 'h2', text: 'When should you leave Atlantis for your flight home?' },
    { type: 'p', text: `${cap(lead('paradise-island'))} before it departs, which is the pickup checkout suggests from Paradise Island. ${THREE_HOURS} The rest is for the drive. You can change the time, but be checked out and in the lobby when it comes.` },
    {
      type: 'faq',
      items: [
        {
          q: 'Does Atlantis have a free airport shuttle?',
          a: 'No. Atlantis says it has no free shuttle to or from the airport. It sells round trips you reserve ahead: a shared shuttle, private cars and SUVs, and a van that takes a wheelchair.',
        },
        {
          q: 'How much is a taxi from Nassau airport to Atlantis for four people?',
          a: `${usd(taxiFromAirport('paradise-island', 4))} by law, with the toll. A private ride with us is ${blogRide('paradise-island', 'one_way', 4)} for four, toll included.`,
        },
        {
          q: 'Can you visit Atlantis if you are not staying there?',
          a: 'Yes, with a day pass, which covers the water park, the aquariums and the beaches. The number sold each day is limited and the price changes with the date, so buy it ahead on the Atlantis site.',
        },
        {
          q: 'How do you get from Atlantis to downtown Nassau?',
          a: `A taxi over the bridge is ${usd(taxiBetween('downtown', 'paradise-island'))} for two by law, plus the toll on the way back to the island. Walking over the bridge is free, and there is a small ferry: see [getting around Nassau](/blog/getting-around-nassau).`,
        },
      ],
    },
    sources(SOURCE.atlantis, SOURCE.atlantisDay, SOURCE.zoneFares, SOURCE.airportTaxis, SOURCE.airportFaqs, SOURCE.airportChecklist, SOURCE.boardAround, SOURCE.bridge, SOURCE.bridgeCards, { label: 'Nassau & Paradise Island Promotion Board: hotels and resorts', url: 'https://www.nassauparadiseisland.com/hotels-resorts' }, { label: 'Ministry of Tourism: Riu Palace Paradise Island', url: 'https://www.bahamas.com/hotels/hotel-riu-palace' }, { label: 'Warwick Paradise Island: the resort\'s own page', url: 'https://www.warwickhotels.com/warwick-paradise-island-bahamas' }),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* Baha Mar and Cable Beach                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

/** "With prices this close" is said only while the two are within five dollars. */
const CLOSE_CALL = Math.abs(gap('cable-beach').by) <= 5 ? 'With prices this close, book ahead' : 'Book ahead'

const BAHA_MAR = guide('bahaMar', {
  slug: 'nassau-airport-to-baha-mar-cable-beach',
  title: 'Getting from Nassau airport to Baha Mar and Cable Beach',
  seoTitle: 'Nassau Airport to Baha Mar: Drive, Fares and Hotels',
  excerpt: `Baha Mar is ${minutes('cable-beach')} from Nassau airport, the closest of the big resorts. What the ride costs, which hotel includes it, and how to get around after.`,
  relatedSlugs: ['nassau-airport-transfer-prices', 'where-to-stay-nassau', 'getting-around-nassau'],
  body: [
    { type: 'p', text: `Baha Mar and the rest of [Cable Beach](/transfers/to/cable-beach) are ${minutes('cable-beach')} from Nassau airport (NAS), closer than downtown or Paradise Island. Our private ride is ${blogRide('cable-beach')} one way or ${blogRide('cable-beach', 'round_trip')} round trip for ${TWO}${sameFareThere('cable-beach', ', the same to every hotel on the beach')}. ${EACH_EXTRA} There is no bridge and no toll on the way.` },
    { type: 'p', text: 'It is a short ride, so the first question is whether you need to arrange one at all. That depends on your hotel.' },
    { type: 'h2', text: 'Does your hotel already include the ride?' },
    { type: 'p', text: `${hotelLink('sandals-bahamas-nassau', 'Sandals')} does. It is an all-inclusive for couples, and the airport transfer is part of the stay, so read your booking before you pay anyone else. At any other hotel, ask when you book: the tourism board says some in Nassau run a free shuttle.` },
    { type: 'h2', text: 'What are the ways to get to Cable Beach?' },
    {
      type: 'table',
      caption: 'From Nassau airport to Cable Beach, for two people',
      head: ['Way', 'One way', 'Good to know'],
      rows: [
        [hotelLink('grand-hyatt-baha-mar', 'Our private ride'), blogRide('cable-beach'), 'Fixed before you fly, your driver at arrivals with your name, your flight followed'],
        ['Taxi', usd(taxiFromAirport('cable-beach')), `The legal fare. ${usd(TAXI.extraPassenger)} for each extra person, no booking needed`],
        ['Baha Mar cars', 'Set by the resort', 'Private cars and vans you book ahead on the Baha Mar site'],
        ['Rental car', 'Varies', 'You drive on the left. Parking at Baha Mar is free, valet included'],
      ],
    },
    { type: 'p', text: `For two people the legal taxi fare is ${taxiBesideOurs('cable-beach')}. For four it is ${usd(taxiFromAirport('cable-beach', 4))}, against ${blogRide('cable-beach', 'one_way', 4)} with us. ${CLOSE_CALL} if you would like a driver waiting for you at a set price, and take a taxi if you would rather not plan.` },
    { type: 'h2', text: 'Which hotel name should you give your driver?' },
    { type: 'p', text: 'Baha Mar is three hotels side by side, with one casino and one water park between them. Use the name on your reservation:' },
    {
      type: 'list',
      items: [
        `${hotelLink('grand-hyatt-baha-mar')} is the big one, with the resort's eight pools at its door.`,
        `${hotelLink('sls-baha-mar')} is the lively one, with a rooftop bar and a nightclub.`,
        `${hotelLink('rosewood-baha-mar')} is the calm one, with a quiet pool of its own, a club for children from four to twelve, and a noon check-out.`,
      ],
    },
    { type: 'p', text: 'Check-in at all three is at 4 PM, and check-out is at 11 AM at the Grand Hyatt and SLS. Guests of all three use the Baha Bay water park free. Work began on a fourth hotel on the beach in February 2026, due to open in 2029, so ask about your view if building next door would bother you.' },
    { type: 'p', text: `Along the same beach, at the same fare, are ${hotelsIn('cable-beach', ['breezes-bahamas', 'goldwynn-resort', 'blue-water-resort', 'westwind-club', 'sandyport-beach-resort'])}. Breezes is all-inclusive, and takes large student groups from March to June. Goldwynn is one of the newest, and every studio and suite there has a kitchen or a kitchenette.` },
    { type: 'h2', text: 'What happens when you land?' },
    { type: 'p', text: `${AT_ARRIVALS_SHORT} ${BAGS_LINE} ${CAR_SEATS}` },
    { type: 'h2', text: 'How do you get around from Cable Beach?' },
    { type: 'p', text: `A taxi to downtown Nassau or the cruise port is ${usd(taxiBetween('cable-beach', 'downtown'))} for two by law, and to Paradise Island ${usd(taxiBetween('cable-beach', 'paradise-island'))} plus the toll. By day the number 10 jitney, the local bus, runs along West Bay Street to downtown for US$1.50 in exact change. Our [guide to getting around Nassau](/blog/getting-around-nassau) has the rest.` },
    { type: 'h2', text: 'When should you leave for your flight home?' },
    { type: 'p', text: `${cap(lead('cable-beach'))} before it departs, however short the drive. That is the pickup checkout suggests, and you can change it. ${THREE_HOURS}` },
    {
      type: 'faq',
      items: [
        {
          q: 'Which is closer to Nassau airport, Baha Mar or Atlantis?',
          a: `Baha Mar. It is ${minutes('cable-beach')} away, against ${minutes('paradise-island')} for [Atlantis on Paradise Island](/blog/nassau-airport-to-atlantis-paradise-island). Our ride is ${blogRide('cable-beach')} to Baha Mar and ${blogRide('paradise-island')} to Atlantis, for ${TWO}.`,
        },
        {
          q: 'Does Baha Mar have a free airport shuttle?',
          a: 'Its questions page offers private cars and vans to book, and mentions no free shuttle. Ask your hotel to be sure.',
        },
        {
          q: 'Can you use the pools or the beach at Baha Mar without staying there?',
          a: 'Not the hotel pools or its stretch of beach, which are for guests. Anyone can visit the casino, the restaurants and the shops, and Baha Bay, the water park, sells day passes.',
        },
      ],
    },
    sources(SOURCE.bahaMar, { label: 'The Tribune, February 2026: work starts on a new hotel at Baha Mar', url: 'https://www.tribune242.com/news/2026/feb/12/new-700m-baha-mar-expansion-will-bring-500-permanent-jobs/' }, { label: 'Sandals Bahamas Nassau: what a stay includes', url: 'https://www.sandals.com/nassau/' }, { label: 'Breezes Bahamas: all-inclusive, with student groups in spring', url: 'https://www.breezes.com/' }, { label: 'Nassau & Paradise Island Promotion Board: hotels and resorts', url: 'https://www.nassauparadiseisland.com/hotels-resorts' }, SOURCE.boardAround, SOURCE.zoneFares, SOURCE.airportTaxis, SOURCE.airportChecklist, SOURCE.airportFaqs, SOURCE.jitneyFare),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* The cruise port                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * What the two timing tables allow, in minutes: our own allowances, said to be ours in the text. The drive is the
 * card's longest, and the time before a flight home is the one checkout suggests (zonePickupLeadMin).
 */
const ALLOW = {
  /** Landing to the curb: off the plane, immigration, bags and customs. */
  landToCurb: 90,
  drive: zone('cruise-port').driveMaxMin,
  /** The port's gate to your own gangway: security, and the walk down the pier. */
  gateToShip: 30,
  /** On board before the ship sails: Norwegian's rule, the strictest we found published. */
  onBoard: 60,
}
/** "1:30 PM" for minutes after midnight. */
function clock(min: number): string {
  const h = Math.floor(min / 60), m = min % 60
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const sailing = (h: number): string[] => {
  const onBoard = h * 60 - ALLOW.onBoard
  const atPort = onBoard - ALLOW.gateToShip
  const leave = atPort - ALLOW.drive
  return [clock(h * 60), clock(onBoard), clock(leave), clock(leave - ALLOW.landToCurb)]
}
const PORT_LEAD = zonePickupLeadMin(zone('cruise-port').code)
const flying = (h: number): string[] => [clock(h * 60), clock(h * 60 + PORT_LEAD - AIRPORT_TIME_MIN), clock(h * 60 + PORT_LEAD)]

const CRUISE_PORT = guide('cruisePort', {
  slug: 'nassau-airport-to-cruise-port',
  title: 'Between Nassau airport and the cruise port: the ride, and the timing',
  seoTitle: 'Nassau Airport to Cruise Port: Ride, Taxi and Timing',
  excerpt: `The cruise port is ${minutes('cruise-port')} from Nassau airport, ${blogRide('cruise-port')} one way for ${TWO}. How early to land before your ship sails, and when to fly after it.`,
  relatedSlugs: ['one-day-in-nassau-from-a-cruise-ship', 'nassau-airport-transfer-prices', 'where-to-stay-nassau'],
  body: [
    { type: 'p', text: `The [Nassau Cruise Port](/transfers/to/cruise-port) is ${minutes('cruise-port')} by road from Nassau airport (NAS). Our private ride is ${blogRide('cruise-port')} one way for ${TWO}, in either direction, and a taxi is ${usd(taxiFromAirport('cruise-port'))} for two by law. The port is off Bay Street, in the middle of downtown, about 14 miles from the airport by the port's own measure. There is no bridge and no toll.` },
    { type: 'p', text: 'The ride is the easy part. What matters is how much time you leave on each side of it, so most of this guide is about that.' },
    { type: 'h2', text: 'Who needs this ride?' },
    { type: 'p', text: 'Not most cruise guests. Nassau is a port ships visit for the day, and the port does not list itself as one where cruises start and finish. So this ride is usually one of three trips:' },
    {
      type: 'list',
      items: [
        'You are joining a ship here, because you missed it at home or arranged to board in Nassau.',
        'You are leaving a cruise in Nassau, to fly home or to stay on at a hotel.',
        'You are flying in to spend the day with family or friends while their ship is in. Our [plan for one day ashore](/blog/one-day-in-nassau-from-a-cruise-ship) will suit you too.',
      ],
    },
    { type: 'h2', text: 'How early should you land before your ship sails?' },
    { type: 'p', text: `Count back from the sailing time. Norwegian wants guests on board an hour before the ship leaves, and other lines set their own limit, so check yours. Then allow ${ALLOW.gateToShip} minutes from the port gate to the ship, ${ALLOW.drive} for the drive, and an hour and a half from landing to the curb. Those last three are our allowances, not a promise from anyone.` },
    {
      type: 'table',
      caption: 'The latest you should land to join a ship in Nassau',
      head: ['Ship sails', 'Be on board', 'Leave the airport', 'Land by'],
      rows: [15, 16, 17, 18].map(sailing),
    },
    { type: 'p', text: 'If this is the first day of your cruise, the limit is earlier still. Royal Caribbean finishes check-in at the pier two hours before sailing, so land at least an hour sooner than the table says.' },
    { type: 'p', text: 'All of that is for a flight that lands on time, and the ship will not wait for one that does not. The safer plan is to fly the day before, which Royal Caribbean suggests to its own guests. Downtown has hotels a short walk from the pier, and [where to stay in Nassau](/blog/where-to-stay-nassau) compares them.' },
    { type: 'p', text: 'Missed the ship at home? Call your cruise line before you book a flight. Royal Caribbean can sometimes let you join at the next port, if your documents are in order and at your own cost, but it has to agree first. At the pier, show your ID and your cruise papers at the security desk in the Arrivals Terminal.' },
    { type: 'h2', text: 'Can you leave a cruise in Nassau and fly home?' },
    { type: 'p', text: 'Only if your cruise line agrees, and lines differ. Royal Caribbean takes requests ahead of time, and gives no refund for the days you miss. Norwegian allows it only in an emergency. Ask before you buy the flight. Then book a one-way ride and tap Swap on [our rides page](/transfers), so it runs from the port to the airport.' },
    { type: 'p', text: `With that settled, the clock to watch is the airport's. ${THREE_HOURS} With the drive, that makes a pickup at the port ${lead('cruise-port')} before your flight, which is what checkout suggests.` },
    {
      type: 'table',
      caption: 'The earliest US flight after a pickup at the port',
      head: ['Picked up at the port', 'At the airport by', 'Earliest flight'],
      rows: [8, 9, 10, 11].map(flying),
    },
    { type: 'p', text: 'The pickup is the time you are out of the gate with your bags, not the time the ship ties up. Getting off can take a while on a big ship, so ask on board when you will be let ashore.' },
    { type: 'h2', text: 'Where can you leave your bags?' },
    { type: 'p', text: 'At the port, not at the airport. The cruise port has baggage storage just outside its terminal, and staff who carry bags to and from it on request. The airport has no luggage storage at all, so with a few hours to spare, spend them downtown. From the gate, [most of old Nassau is a short walk](/blog/things-to-see-in-nassau).' },
    { type: 'h2', text: 'Where does your driver meet you?' },
    { type: 'p', text: `At the airport: ${AT_ARRIVALS_SHORT.charAt(0).toLowerCase()}${AT_ARRIVALS_SHORT.slice(1)} At the port, settle the exact spot with your driver before the day. We send you their name, the vehicle and its registration plate, and how to reach them.` },
    { type: 'p', text: bookAhead('ship') },
    { type: 'p', text: `${BAGS_LINE} Coming with more, as cruise guests often do? Say so under "Anything we should know?" at checkout, so the vehicle fits.` },
    {
      type: 'faq',
      items: [
        {
          q: 'How much is a taxi from Nassau airport to the cruise port for four people?',
          a: `${usd(taxiFromAirport('cruise-port', 4))} by law. Our private ride is ${blogRide('cruise-port', 'one_way', 4)} for four. Either way two carry-on pieces each are included.`,
        },
        {
          q: 'Is there a shuttle between the airport and the port?',
          a: 'The port lists none, and public buses may not operate at the airport. It is a taxi, a private ride or a rental car.',
        },
        {
          q: 'Can family see you off at the ship?',
          a: 'As far as the Arrivals Terminal. Past that point the port lets in only people who are sailing or have business there.',
        },
      ],
    },
    sources(SOURCE.port, SOURCE.portFaqs, SOURCE.portServices, SOURCE.norwegian, { label: 'Royal Caribbean: when to arrive on the first day', url: 'https://www.royalcaribbean.com/faq/questions/cruise-ship-port-arrival-time' }, SOURCE.royalMissed, SOURCE.royalEarly, SOURCE.airportChecklist, SOURCE.airportFaqs, SOURCE.zoneFares),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* The cards and the list                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

/** The guides that end on one ride, and the hotel (or the pier) whose fare their card shows. The fares guide sells every area, so it has no one card. */
export const BLOG_ROUTE_CARDS: Readonly<Record<string, string>> = {
  [ATLANTIS.slug]: 'atlantis-the-royal',
  [BAHA_MAR.slug]: 'grand-hyatt-baha-mar',
  [CRUISE_PORT.slug]: 'nassau-cruise-port',
}

export const RIDE_POSTS: BlogPost[] = [FARES, ATLANTIS, BAHA_MAR, CRUISE_PORT]
