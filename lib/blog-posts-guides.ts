/**
 * The journal's three planning guides: getting around Nassau, where to stay, and when to go.
 *
 * Every outside fact comes from a page in the guide's `sources` block, read on the day the guide is dated. The taxi
 * fares are the law's (lib/blog-prices TAXI), the weather is the airport's own climate record (NORMALS below), and
 * every sentence about a wettest or dearest month is worked out from the numbers beside it, never typed.
 */
import type { BlogPost } from './blog-types'
import { blogFrom, blogPrice, blogPriceNumber, blogRide, taxiBetween, taxiByTheHour, TAXI, usd } from './blog-prices'
import {
  AREAS, EACH_EXTRA, OTHER_HOTEL, SOURCE, TWO, areaLink, areaWords, cap, checkSays, guide, hotelLink, hotelsIn, inWords, listAnd,
  minutes, minutesShort, pickedUpInNassau, says, sources, tourHourCount, tourHours, tourLink,
} from './blog-words'

/* ------------------------------------------------------------------------------------------------------------------ */
/* Getting around                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

const MINISTRY_FAQ = { label: 'Ministry of Tourism: questions and answers, with driving and spring break', url: 'https://www.bahamas.com/plan-your-trip/island-faq' }

const toPI = (a: string) => `${usd(taxiBetween(a, 'paradise-island'))}, plus the toll`
/** The cheapest of the in-town fares, for the first line of the table. */
const CHEAPEST_TAXI = usd(Math.min(...Object.values(TAXI.between).flatMap((to) => Object.values(to))))

const DRIVER = 203
says([DRIVER], 'You choose the stops, and can change your mind on the way', 'Waiting time at every stop', 'The Paradise Island bridge toll')
/** The same hours in a taxi hired by the hour, by law, for a car of up to five and for anything bigger. */
const HOURS = tourHourCount(DRIVER)
const BY_HOUR = { car: taxiByTheHour(HOURS, 'upToFive'), van: taxiByTheHour(HOURS, 'larger') }
/** Our price beside those two, said only while it is so: " That is about the price of ... for up to five of you, and less ... for six or seven." */
const BESIDE_THE_HOUR = (() => {
  const [five, seven] = [blogPriceNumber(DRIVER, 5), blogPriceNumber(DRIVER, 7)]
  if (Math.abs(five - BY_HOUR.car) > 10 || seven >= BY_HOUR.van) return ''
  return ' That is about what the hourly taxi costs for up to five of you, and less than it for six or seven.'
})()

/** The ride to the dolphins (Dolphin Encounters' FAQ and program pages, and Atlantis's Dolphin Cay page, read Dec 20 2026). */
const DOLPHINS = 204
says([DOLPHINS], 'Paradise Island Ferry Terminal', 'Dolphin Cay', 'Your dolphin program, booked and paid with Dolphin Encounters or Atlantis')
const DOLPHIN_FAQ = { label: 'Dolphin Encounters: questions and answers, with where to check in and how long a visit lasts', url: 'https://www.dolphinencounters.com/faq' }
const DOLPHIN_PROGRAM = { label: 'Dolphin Encounters: the Dolphin Encounter program, and what its ticket leaves out', url: 'https://www.dolphinencounters.com/programs/dolphin-encounter' }
const DOLPHIN_CAY = { label: 'Atlantis: Dolphin Cay, with the day pass guests from other hotels need', url: 'https://www.atlantisbahamas.com/things-to-do/dolphin-cay' }

const GETTING_AROUND = guide('gettingAround', {
  slug: 'getting-around-nassau',
  title: 'Getting around Nassau: taxis, jitneys, the ferry and your own driver',
  seoTitle: 'Getting Around Nassau: Taxi Fares, Buses, Ferry',
  excerpt: 'How to get around Nassau without a car: the legal taxi fare between areas, the US$1.50 jitney, the ferry to Paradise Island, and a driver for half a day.',
  relatedSlugs: ['nassau-airport-transfer-prices', 'where-to-stay-nassau', 'things-to-see-in-nassau'],
  body: [
    { type: 'p', text: `You do not need a car in Nassau. Taxis go everywhere, at fares the government sets between zones: ${usd(taxiBetween('cable-beach', 'downtown'))} for two people from Cable Beach to downtown, for example. By day the jitney, the local bus, covers the same road for US$1.50. And downtown itself, with the cruise port in the middle of it, is small enough to walk.` },
    {
      type: 'table',
      caption: 'Ways to get around Nassau',
      head: ['Way', 'Price', 'Best for'],
      rows: [
        ['Taxi', `From ${CHEAPEST_TAXI} for two`, 'Anywhere, door to door'],
        ['Jitney', 'US$1.50', 'Cable Beach and downtown, in daylight'],
        ['Ferry', 'About US$7 each way', 'Downtown to Paradise Island'],
        ['On foot', 'Free', 'Downtown, and over the bridge to Paradise Island'],
        ['Rental car', 'Varies', 'Several days of exploring on your own'],
        [tourLink(DRIVER, 'Our private driver'), `${blogPrice(DRIVER, 1)} for ${inWords(HOURS)} hours`, 'Several stops in one outing'],
      ],
    },
    { type: 'h2', text: 'How much is a taxi in Nassau?' },
    { type: 'p', text: 'Nassau\'s taxis have no meters. The law sets the most a driver may charge for two passengers, and it is the same in both directions. These are the trips visitors make most:' },
    {
      type: 'table',
      caption: 'The legal taxi fare for two people, between areas',
      head: ['Between', 'Fare for two'],
      rows: [
        ['Downtown and the cruise port', usd(taxiBetween('downtown', 'cruise-port'))],
        ['Downtown and Paradise Island', toPI('downtown')],
        ['The cruise port and Paradise Island', toPI('cruise-port')],
        ['Cable Beach and downtown', usd(taxiBetween('cable-beach', 'downtown'))],
        ['Cable Beach and the cruise port', usd(taxiBetween('cable-beach', 'cruise-port'))],
        ['Cable Beach and Paradise Island', toPI('cable-beach')],
      ],
    },
    { type: 'p', text: `Each extra person is ${usd(TAXI.extraPassenger)}, and children under three ride free. The bridge toll is ${usd(TAXI.bridgeToll)}, paid on the way to Paradise Island. Agree on the fare before you get in, tip about 15%, and ask first if you want to pay by card, because not every driver takes one. For the ride from the airport, see [what it costs to every area](/blog/nassau-airport-transfer-prices).` },
    { type: 'p', text: 'How do you know a taxi is licensed? Look for a yellow license plate marked TN, which is what the Canadian government tells its own travelers to check.' },
    { type: 'h2', text: 'How do the jitneys work?' },
    { type: 'p', text: 'Jitneys are small buses, each with its route number on the front. The one visitors want is the 10, which runs from downtown along West Bay Street to Cable Beach and Baha Mar, and back. Wait at a stop or wave one down, call out "bus stop" when you want to get off, and pay the driver as you leave: US$1.50, in exact change.' },
    { type: 'p', text: 'They run from about 6:30 in the morning to the early evening, with very few on Sundays and holidays. There is no official timetable, so ask the driver when the last one goes back. They do not cross to Paradise Island, and they may not serve the airport. After dark, take a taxi.' },
    { type: 'h2', text: 'How do you get from downtown to Paradise Island?' },
    { type: 'p', text: 'By a small ferry, if you are not in a hurry. People call it the water taxi. It leaves from the waterfront beside the cruise port, takes about ten minutes and costs about US$7 each way. The port lists a boat every half hour from 9 AM. How late they run changes, so before you cross, ask when the last one comes back.' },
    { type: 'p', text: 'You can also walk over the bridge for nothing. The port gives it 45 minutes from the pier, so take water and go early. Or take a taxi, which is ten minutes.' },
    { type: 'h2', text: 'Is there Uber in Nassau?' },
    { type: 'p', text: 'No. Uber has no license to operate in The Bahamas, and the tourism board says there is no Lyft either. What there is instead is an app for the taxis themselves: Aqua Rides, which the taxi union backs, has more than 300 licensed drivers on it and shows an estimate from the government\'s fares before you confirm.' },
    { type: 'h2', text: 'Should you rent a car?' },
    { type: 'p', text: 'Only if you want several days of beaches at your own pace. You drive on the left, usually in a car built for the United States, with its wheel on the left as well, and Nassau\'s traffic is heavy. Avis, Budget, Dollar and Hertz have desks at the airport, and visitors may drive on their license from home for up to three months. Parking is free at Baha Mar and US$21 a day at Atlantis.' },
    { type: 'h2', text: 'When is a driver for half a day worth it?' },
    { type: 'p', text: `When you want to stop more than twice. A taxi hired by the hour may charge ${usd(TAXI.firstHour.upToFive)} for the first hour and ${usd(TAXI.halfHour.upToFive)} for each half hour after it, in a car for up to five: ${usd(BY_HOUR.car)} for ${inWords(HOURS)} hours. In a bigger one the same time comes to ${usd(BY_HOUR.van)}.` },
    { type: 'p', text: `Our ${tourLink(DRIVER)} is ${pickedUpInNassau(DRIVER)}, for ${tourHours(DRIVER)}.${BESIDE_THE_HOUR} You choose the stops and can change your mind on the way, and the waiting time and the bridge toll are in the price. Beaches, Bay Street and a long lunch fit easily. If you would rather have the stops chosen for you, the ${tourLink(201)} covers the old town in ${tourHours(201)}.` },
    { type: 'p', text: `To the dolphins. Dolphin Encounters' boat for Blue Lagoon Island leaves from the Paradise Island Ferry Terminal, the one building between the two bridges, and its tickets leave out getting there from your hotel. Dolphin Cay is at Atlantis, where guests from other hotels need a day pass. Our ${tourLink(DOLPHINS)} is ${pickedUpInNassau(DOLPHINS)}: your driver takes you to either and is there when you are done. The dolphin program itself is booked and paid with them.` },
    {
      type: 'faq',
      items: [
        {
          q: 'How do you get from Baha Mar to Atlantis?',
          a: `By taxi it is ${usd(taxiBetween('cable-beach', 'paradise-island'))} for two, plus the ${usd(TAXI.bridgeToll)} toll. For less, take the number 10 jitney downtown and the ferry across, by day.`,
        },
        {
          q: 'Can you pay for buses and taxis in US dollars?',
          a: 'Yes. The Bahamian dollar is worth exactly one US dollar, and both are taken everywhere. Keep small bills and coins for the jitney.',
        },
        {
          q: 'Can you rent a scooter in Nassau?',
          a: 'Yes, at the cruise port among other places. Traffic keeps to the left and is heavy in town, so think twice if you have not ridden on that side before.',
        },
      ],
    },
    sources(
      SOURCE.zoneFares, SOURCE.hourFares, SOURCE.boardAround, SOURCE.jitneyFare,
      { label: 'Bahama Atlas, June 2026: the jitney routes and hours', url: 'https://bahamaatlas.com/guides/jitney-bus-system' },
      SOURCE.airportFaqs, SOURCE.portAround, SOURCE.portSights, SOURCE.bridge, SOURCE.rideApps, SOURCE.canada, SOURCE.uk, MINISTRY_FAQ, SOURCE.atlantis, SOURCE.bahaMar,
      DOLPHIN_FAQ, DOLPHIN_PROGRAM, DOLPHIN_CAY,
    ),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* Where to stay                                                                                                       */
/* ------------------------------------------------------------------------------------------------------------------ */

/** Who each area suits, in a table cell. Every ride area has one, or the build fails. */
const SUITS: Readonly<Record<string, string>> = {
  'paradise-island': 'Atlantis, Cabbage Beach, families',
  'cable-beach': 'Baha Mar, beach resorts, a short ride in',
  downtown: 'Walking to the sights, food and museums',
  'cruise-port': 'Nights before or after a cruise',
  'lyford-cay': 'Quiet inns, snorkeling, early flights',
  'south-ocean': 'Golf and the marina at Albany',
  montagu: 'Small hotels between town and the bridge',
}
for (const a of AREAS) if (!SUITS[a]) throw new Error(`The guide to where to stay has no line for ride area "${a}"`)

const WHERE_TO_STAY = guide('whereToStay', {
  slug: 'where-to-stay-nassau',
  title: 'Where to stay in Nassau: seven areas, and who each one suits',
  seoTitle: 'Where to Stay in Nassau: Best Areas and Hotels',
  excerpt: 'Paradise Island, Cable Beach, Downtown Nassau or somewhere quieter: who each area suits, the hotels in it, the drive from the airport and what the ride costs.',
  relatedSlugs: ['nassau-airport-transfer-prices', 'getting-around-nassau', 'best-time-to-visit-nassau'],
  body: [
    { type: 'p', text: 'Most visitors to Nassau choose between two areas. Paradise Island has Atlantis and the famous beach. Cable Beach has Baha Mar, more kinds of hotel and the shorter ride from the airport. Stay downtown if you would rather walk out of the door into the old town, and in the west if you came for quiet.' },
    {
      type: 'table',
      caption: 'Nassau\'s areas compared',
      // The minutes stand in the heading, so the fare still shows on a phone without scrolling the table.
      head: ['Area', 'Good for', 'Minutes from the airport', 'Our ride, one way'],
      rows: AREAS.map((a) => [areaLink(a, cap(areaWords(a).replace(/^the /, ''))), SUITS[a], minutesShort(a).replace(/ min$/, ''), blogRide(a)]),
    },
    { type: 'p', text: `The fares are for ${TWO}. ${EACH_EXTRA} Wherever you stay, our tours pick you up there too.` },
    { type: 'h2', text: 'Paradise Island: Atlantis and the long beach' },
    { type: 'p', text: `A small island of resorts across the bridge from the old town. Cabbage Beach runs for two miles along its north shore, and Atlantis, with its water park, takes up the middle. Atlantis is five hotels, and [our guide to getting there](/blog/nassau-airport-to-atlantis-paradise-island) says which is which. For all-inclusive and adults only, there are ${hotelsIn('paradise-island', ['riu-palace-paradise-island', 'warwick-paradise-island'])}. For a kitchen and more room, look at ${hotelsIn('paradise-island', ['paradise-island-beach-club', 'sunrise-beach-club', 'bay-view-suites-paradise-island'])}. Guests at ${hotelLink('comfort-suites-paradise-island', 'Comfort Suites')}, next door to Atlantis, use its water park too, and ${hotelLink('the-ocean-club-four-seasons', 'The Ocean Club')} is the one for a special occasion.` },
    { type: 'h2', text: 'Cable Beach: Baha Mar and the short ride' },
    { type: 'p', text: `Two and a half miles of beach between the airport and downtown. Baha Mar's three hotels, ${hotelsIn('cable-beach', ['grand-hyatt-baha-mar', 'sls-baha-mar', 'rosewood-baha-mar'])}, share a casino, a golf course and a water park. On the same sand, ${hotelLink('sandals-bahamas-nassau', 'Sandals')} is all-inclusive for couples and ${hotelLink('breezes-bahamas', 'Breezes')} is all-inclusive for anyone. ${hotelLink('goldwynn-resort', 'Goldwynn')} is newer and smaller, with a kitchen or kitchenette in every suite. This is also the one resort area with a bus to town.` },
    { type: 'h2', text: 'Downtown Nassau: the old town on foot' },
    { type: 'p', text: `The choice for people who like a city. ${hotelLink('british-colonial-nassau', 'British Colonial')} has stood over the harbor for more than a century, with its own beach. ${hotelLink('graycliff-hotel', 'Graycliff')} is an 18th-century mansion with 20 rooms, a famous wine cellar and its own cigar makers. ${hotelLink('margaritaville-beach-resort', 'Margaritaville')} has a water park of its own, which children will vote for. Across the road from Junkanoo Beach are ${hotelsIn('downtown', ['holiday-inn-express-nassau', 'el-greco-hotel'])}, with ${hotelLink('courtyard-nassau-downtown', 'the Courtyard by Marriott')} on the same stretch, and ${hotelLink('towne-hotel', 'the Towne Hotel')} is in the middle of it all.` },
    { type: 'h2', text: 'The cruise port: one night before the ship' },
    { type: 'p', text: `Nobody stays at the port itself, but every downtown hotel is close to it. If you are joining or leaving a ship in Nassau, sleep downtown and walk or take a short taxi. [The airport and cruise port guide](/blog/nassau-airport-to-cruise-port) works out the times.` },
    { type: 'h2', text: 'Lyford Cay and Love Beach: quiet, in the west' },
    { type: 'p', text: `Small places near good snorkeling, ${minutes('lyford-cay')} from the airport. ${hotelLink('compass-point-beach-resort', 'Compass Point')} is beside the reefs at Love Beach. ${hotelLink('a-stones-throw-away')} has eight rooms and two suites on a hill above the coast, and ${hotelLink('orange-hill-beach-inn', 'Orange Hill')} is where the divers stay. ${hotelLink('ocean-west-boutique-hotel', 'Ocean West')} is five minutes from the airport, for an early flight. ${hotelLink('the-island-house', 'The Island House')} has 30 rooms, a cinema and a spa. Going to town means a taxi each way, so a rental car earns its keep.` },
    { type: 'h2', text: 'South Ocean, and Montagu' },
    { type: 'p', text: `In the southwest, ${hotelLink('albany-bahamas')} is a 600-acre resort community with a marina and a golf course designed by Ernie Els, and little else around it. East of downtown, near the harbor, Montagu has small hotels: ${hotelsIn('montagu', ['nassau-harbour-club', 'orchard-garden-hotel', 'montagu-beach-inn', 'red-carpet-inn'])}. They are near the Paradise Island bridge, a short drive from both the beach and the town.` },
    { type: 'h2', text: 'Paradise Island or Cable Beach?' },
    {
      type: 'table',
      caption: 'The two big resort areas side by side',
      head: ['What', 'Paradise Island', 'Cable Beach'],
      rows: [
        ['The big resort', 'Atlantis', 'Baha Mar'],
        ['Its water park', 'Aquaventure, 141 acres', 'Baha Bay, 15 acres'],
        ['From the airport', minutesShort('paradise-island'), minutesShort('cable-beach')],
        ['Our ride, one way', blogRide('paradise-island'), blogRide('cable-beach')],
        ['Taxi downtown, for two', usd(taxiBetween('downtown', 'paradise-island')), usd(taxiBetween('cable-beach', 'downtown'))],
        ['Bus downtown', 'None', 'Jitney 10, US$1.50'],
      ],
    },
    { type: 'p', text: 'With children who live for water slides, Paradise Island. For couples, for a shorter trip, or for anyone who wants to choose between several beach hotels, Cable Beach. They are one taxi ride apart, so whichever you pick, you can still spend a day at the other.' },
    {
      type: 'faq',
      items: [
        {
          q: 'Is it better to stay in Nassau or on Paradise Island?',
          a: 'Paradise Island is across a bridge from Nassau, so you are choosing a resort island or the town, not two different trips. Stay on the island for the beach and Atlantis, and in Nassau for more choice and an easier ride from the airport.',
        },
        {
          q: 'Can you stay in Nassau without a car?',
          a: 'Yes, on Paradise Island, on Cable Beach and downtown. In the west and the south you will want a car, or a driver for the days you go out: see [getting around Nassau](/blog/getting-around-nassau).',
        },
        {
          q: 'What if our villa or hotel is not on your list?',
          a: OTHER_HOTEL,
        },
      ],
    },
    sources(
      { label: 'Nassau & Paradise Island Promotion Board: hotels and resorts', url: 'https://www.nassauparadiseisland.com/hotels-resorts' },
      { label: 'Ministry of Tourism: hotels in Nassau and Paradise Island', url: 'https://www.bahamas.com/hotels' },
      { label: 'Nassau & Paradise Island Promotion Board: Cabbage Beach', url: 'https://www.nassauparadiseisland.com/experiences/beaches/cabbage-beach' },
      { label: 'Ministry of Tourism: Cable Beach', url: 'https://www.bahamas.com/natural-wonders/cable-beach' },
      { label: 'Warwick Paradise Island: the resort\'s own page', url: 'https://www.warwickhotels.com/warwick-paradise-island-bahamas' },
      { label: 'Breezes Bahamas: the resort\'s own page', url: 'https://www.breezes.com/' },
      { label: 'Albany: the resort\'s own page', url: 'https://www.albanybahamas.com/' },
      SOURCE.bahaMar, SOURCE.atlantis, SOURCE.zoneFares, SOURCE.boardAround,
    ),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* When to go                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const

/**
 * The airport's climate normals for 1991 to 2020, as the Bahamas Department of Meteorology reported them to the World
 * Meteorological Organization (station 78073; the file is in the guide's sources). Temperatures are in Celsius and rain
 * in millimeters, as published; the guide prints Fahrenheit and inches worked out from them.
 * tests/unit/blog-guides.spec.tsx adds the twelve months up to the file's own yearly totals.
 */
export const NORMALS = {
  highC: [26.1, 26.6, 27.2, 28.7, 30.2, 31.8, 32.7, 32.8, 32.2, 30.6, 28.3, 26.8],
  lowC: [18.2, 18.5, 19.1, 21.0, 22.4, 24.2, 25.0, 25.0, 24.7, 23.6, 21.2, 19.6],
  rainMm: [44.7, 48.3, 54.1, 73.9, 139.2, 220.0, 158.2, 211.1, 195.6, 150.6, 86.6, 43.2],
  rainDays: [7, 5, 6, 7, 10, 15, 16, 18, 17, 13, 9, 7],
}
/**
 * The Ministry of Tourism's own counts: people who stayed in Nassau and Paradise Island in 2025, and the hotels'
 * average nightly rate in 2024, in US dollars, with the share of rooms that were full.
 */
export const VISITORS_2025 = [104036, 109314, 142733, 123480, 108822, 118999, 124127, 88067, 40996, 60525, 89019, 121519]
export const HOTELS_2024 = {
  rate: [426.56, 458.62, 577.19, 455.06, 364.20, 382.48, 406.53, 353.86, 251.48, 294.72, 397.48, 526.85],
  full: [72.6, 77.4, 80.4, 75.6, 71.4, 76.0, 77.5, 60.7, 35.4, 45.3, 61.1, 69.3],
}

const f = (c: number) => Math.round(c * 9 / 5 + 32)
const inches = (mm: number) => (mm / 25.4).toFixed(1)
/** The months with the highest (or lowest) of a set of figures, in calendar order: "June, August and September". */
function months(of: number[], n: number, which: 'most' | 'least'): string {
  const order = of.map((v, i) => ({ v, i })).sort((a, b) => (which === 'most' ? b.v - a.v : a.v - b.v)).slice(0, n)
  return listAnd(order.sort((a, b) => a.i - b.i).map(({ i }) => MONTHS[i]))
}
const at = (of: number[], month: (typeof MONTHS)[number]) => of[MONTHS.indexOf(month)]
const rate = (n: number) => usd(Math.round(n))
/** December to April, the months the guide calls the best weather. */
const WINTER_HIGHS = [11, 0, 1, 2, 3].map((i) => NORMALS.highC[i])
const DEAREST = months(HOTELS_2024.rate, 1, 'most') as (typeof MONTHS)[number]
const CHEAPEST = months(HOTELS_2024.rate, 1, 'least') as (typeof MONTHS)[number]
const SECOND_BUSIEST = MONTHS[VISITORS_2025.indexOf([...VISITORS_2025].sort((a, b) => b - a)[1])]
// What the words below say and the figures must go on saying: each throws when they part.
if (months(VISITORS_2025, 1, 'most') !== DEAREST) throw new Error('The guide to when to go calls one month the dearest and the busiest, and the figures name two')
if (SECOND_BUSIEST !== 'July') throw new Error(`The guide to when to go says the second busiest month has the schools out, and the figures say ${SECOND_BUSIEST}`)
if (months(HOTELS_2024.rate, 5, 'most') !== 'January, February, March, April and December') throw new Error('The guide to when to go says hotels cost the most from December to April, and the figures say otherwise')
// "The four driest months run from December to March": held to the record, so the sentence cannot outlive it.
if (months(NORMALS.rainMm, 4, 'least') !== 'January, February, March and December') throw new Error('The guide to when to go says December to March are the four driest months, and NORMALS says otherwise')

const WHEN_TO_GO = guide('whenToGo', {
  slug: 'best-time-to-visit-nassau',
  title: 'The best time to visit Nassau, month by month',
  seoTitle: 'Best Time to Visit Nassau: Weather by Month',
  excerpt: 'December to April has the best weather in Nassau, and the highest prices. The weather for every month, hurricane season, Junkanoo, crowds and what to pack.',
  relatedSlugs: ['where-to-stay-nassau', 'things-to-see-in-nassau', 'nassau-airport-transfer-prices'],
  body: [
    { type: 'p', text: `The best weather in Nassau runs from December to April: dry days that reach ${f(Math.min(...WINTER_HIGHS))} to ${f(Math.max(...WINTER_HIGHS))}°F, and cool evenings. It is also when hotels cost the most. If the price matters more than a perfect forecast, look at May, or at November.` },
    { type: 'p', text: 'Here is each month from thirty years of records at Nassau airport, then the crowds, the hurricanes and the parades.' },
    { type: 'h2', text: 'What is the weather like in Nassau each month?' },
    {
      type: 'table',
      caption: 'Average weather at Nassau airport, 1991 to 2020',
      head: ['Month', 'High', 'Low', 'Rain', 'Rainy days'],
      rows: MONTHS.map((m, i) => [m, `${f(NORMALS.highC[i])}°F`, `${f(NORMALS.lowC[i])}°F`, `${inches(NORMALS.rainMm[i])} in`, String(NORMALS.rainDays[i])]),
    },
    { type: 'p', text: `The four driest months run from December to March. The wettest are ${months(NORMALS.rainMm, 3, 'most')}, when it rains on about half the days, mostly in heavy showers that soon pass. It never gets cold by northern standards: the coolest nights of the year average ${f(Math.min(...NORMALS.lowC))}°F.` },
    { type: 'p', text: 'The sea is warm enough to swim in all year, from the mid-70s in winter to the low 80s in summer.' },
    { type: 'h2', text: 'When is Nassau cheapest, and when is it busiest?' },
    {
      type: 'table',
      caption: 'Hotels and visitors in Nassau and Paradise Island',
      head: ['Month', 'Average room, 2024', 'Rooms full, 2024', 'Visitors staying, 2025'],
      rows: MONTHS.map((m, i) => [m, rate(HOTELS_2024.rate[i]), `${Math.round(HOTELS_2024.full[i])}%`, VISITORS_2025[i].toLocaleString('en-US')]),
    },
    { type: 'p', text: `These are the Ministry of Tourism's own figures. ${DEAREST} costs the most and is the busiest, with spring break on top of the good weather: an average room was ${rate(at(HOTELS_2024.rate, DEAREST))} a night. ${SECOND_BUSIEST} comes second for visitors, with the schools out. ${CHEAPEST} is the cheapest, at ${rate(at(HOTELS_2024.rate, CHEAPEST))}, with about a third of the rooms taken. It is a bargain with a catch: it is also the height of hurricane season, and the quiet weeks are when hotels do their repairs, so ask what will be open.` },
    { type: 'p', text: `The middle ground is May and November. May rooms averaged ${rate(at(HOTELS_2024.rate, 'May'))}, and November is drier than any month from May to October.` },
    { type: 'h2', text: 'When is hurricane season?' },
    { type: 'p', text: 'From June 1 to November 30, with the peak from August to October. Most weeks pass without a storm, but one can ground flights, so if you come in those months book a room you can change, buy travel insurance that covers hurricanes, and watch the forecast in the week before. Many hotels here have a hurricane policy: ask for it when you book. If your airline cancels your flight, tell us before it was due to land and we will move your pickup.' },
    { type: 'h2', text: 'When is Junkanoo?' },
    { type: 'p', text: 'Junkanoo is the great Bahamian street parade, with cowbells, goatskin drums, brass and costumes made by hand from crepe paper. Nassau has two each winter, on Bay Street, through the night: the Boxing Day parade, which starts at 10 PM on Christmas night, and the New Year\'s parade, at 2 AM on January 1. Those are the times for December 2026 and January 2027, so check them in a later year. Tickets for the stands are sold in the ALIV Events app and in ALIV stores.' },
    { type: 'p', text: 'If you miss them, the Bahamas Museum of Junkanoo at the cruise port is open all year, and there are smaller rush-outs around Independence Day, July 10. Book rooms and rides early for both parades: downtown fills up and roads close.' },
    { type: 'h2', text: 'What should you pack?' },
    {
      type: 'list',
      items: [
        'A light jacket or a sweater for evenings from December to February.',
        'A small umbrella or a rain jacket from May to October.',
        'Something to wear over a swimsuit. In town, in shops and in restaurants, people cover up.',
        'Sunscreen, a hat and comfortable shoes for the hills downtown.',
        'No plug adapter, if you come from the United States or Canada: the sockets are the same.',
      ],
    },
    { type: 'p', text: `Whatever the month, mornings are the best time to be outdoors. The [sights of old Nassau](/blog/things-to-see-in-nassau) take about two hours with a driver, which leaves the hot part of the day for the beach. Our ${tourLink(201)} picks you up at your hotel and is ${blogFrom(201)}.` },
    {
      type: 'faq',
      items: [
        {
          q: 'What is the rainiest month in Nassau?',
          a: `${months(NORMALS.rainMm, 1, 'most')}, with ${inches(Math.max(...NORMALS.rainMm))} inches on average. ${months(NORMALS.rainDays, 1, 'most')} has the most rainy days, about ${Math.max(...NORMALS.rainDays)}.`,
        },
        {
          q: 'Is Nassau warm enough to swim in January?',
          a: `For most people, yes. The sea is in the mid-70s and the days reach about ${f(at(NORMALS.highC, 'January'))}°F. Bring a layer for the evening, when it drops toward ${f(at(NORMALS.lowC, 'January'))}°F.`,
        },
        {
          q: 'When is spring break in Nassau?',
          a: 'From late February to the middle of April. Breezes on Cable Beach takes large student groups from March to June, and Junkanoo Beach downtown is where many of them go, so choose another corner if you want a quiet week.',
        },
      ],
    },
    sources(
      { label: 'NOAA and the World Meteorological Organization: climate normals for Nassau airport, 1991 to 2020', url: 'https://www.ncei.noaa.gov/data/oceans/archive/arc0216/0253808/2.2/data/0-data/Region-4-WMO-Normals-9120/Bahamas/CSV/LyndenPindlingIntlAirport_78073.csv' },
      { label: 'Ministry of Tourism: hotel performance in 2024', url: 'https://www.tourismtoday.com/sites/default/files/docs/Bahamas%20Hotel%20Performance%202024%20%282%29.pdf' },
      { label: 'Ministry of Tourism: stopover visitors by month and island', url: 'https://www.tourismtoday.com/sites/default/files/docs/Stopover%20By%20Month%20and%20Island%20Comparision%202015-2026.pdf' },
      { label: 'US Climate Prediction Center: the Atlantic hurricane season', url: 'https://www.cpc.ncep.noaa.gov/products/outlooks/hurricane.shtml' },
      SOURCE.junkanoo,
      { label: 'Our News: the Boxing Day parade starts on Christmas night', url: 'https://ournews.bs/national-junkanoo-authority-addresses-sabbath-concerns-over-boxing-day-junkanoo-parade/' },
      { label: 'Ministry of Tourism: Junkanoo through the year', url: 'https://www.bahamas.com/events/junkanoo' },
      MINISTRY_FAQ,
      { label: 'Bahamas Museum of Junkanoo: hours and questions', url: 'https://www.bahamasmuseumofjunkanoo.com/junkanoo-museum-faqs/' },
      { label: 'Ministry of Tourism: Junkanoo Beach', url: 'https://www.bahamas.com/natural-wonders/junkanoo-beach' },
      { label: 'Breezes Bahamas: the resort\'s own page', url: 'https://www.breezes.com/' },
      SOURCE.boardInfo, SOURCE.portFaqs,
    ),
  ],
})

checkSays()

export const GUIDE_POSTS: BlogPost[] = [GETTING_AROUND, WHERE_TO_STAY, WHEN_TO_GO]
