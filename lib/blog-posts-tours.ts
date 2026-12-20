/**
 * The journal's three guides to a day out: one day ashore from a cruise ship, the sights of old Nassau, and the Fish Fry
 * with the marching flamingos. Each ends on one of our tours (BLOG_TOUR_CARDS).
 *
 * Every price of ours is the catalogue's (lib/blog-prices), and what a sentence says a tour includes is held to its
 * entry by says(), so a tour that changes fails the build here. Other people's prices and hours come from each place's
 * own page, read on the day the guide is dated and listed in its `sources`. Where two official pages disagree, the guide
 * says so.
 */
import type { BlogPost } from './blog-types'
import { TAXI, blogFrom, blogUnit, blogPrice, taxiBetween, usd } from './blog-prices'
import { isTourPaused } from './tour-pause'
import { SOURCE, checkSays, guide, inWords, says, sources, tour, tourHourCount, tourHours, tourLink } from './blog-words'

const CITY = 201
const FLAMINGOS = 202
const DRIVER = 203
const ALL = [CITY, FLAMINGOS, DRIVER]

says(ALL, 'Hotel or cruise port pickup', 'Private car or van', 'Drop-off where we picked you up', 'Put your ship and its all-aboard time in the note when you book')
says([CITY], 'Queen\'s Staircase', 'Fort Charlotte', 'Parliament Square', 'Cable Beach by the sea road, or over the bridge to Paradise Island', 'Entry fees where a sight charges one, such as Fort Charlotte')
says([FLAMINGOS], 'The marching flamingos at Ardastra Gardens', 'Lunch at the Fish Fry on Arawak Cay', 'The Queen\'s Staircase, Fort Charlotte and Parliament Square', 'Entry to Ardastra Gardens and to Fort Charlotte, paid at the gate', 'If a show is off, your driver offers another stop')
says([DRIVER], 'You choose the stops, and can change your mind on the way', 'Waiting time at every stop', 'Love Beach', 'Cabbage Beach')

/** The plans by hours ashore: a tour is offered only in a plan it fits, with an hour to spare. */
function fits(id: number, hours: number): void {
  if (tourHourCount(id) > hours - 1) throw new Error(`The cruise guide puts tour ${id} (${tour(id).duration}) in a plan for ${hours} hours ashore, and it no longer fits`)
}
fits(CITY, 4)
fits(FLAMINGOS, 6)
fits(DRIVER, 8)

/* ------------------------------------------------------------------------------------------------------------------ */
/* One day from a cruise ship                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

const CRUISE_DAY = guide('cruiseDay', {
  slug: 'one-day-in-nassau-from-a-cruise-ship',
  title: 'One day in Nassau from a cruise ship, planned by the hours you have',
  seoTitle: 'One Day in Nassau From a Cruise Ship: What to Do',
  excerpt: 'What you can walk to from the Nassau cruise port, plans for four, six and eight hours ashore, tours that meet you at the port, and when to be back on board.',
  relatedSlugs: ['things-to-see-in-nassau', 'nassau-fish-fry-and-flamingos', 'getting-around-nassau'],
  body: [
    { type: 'p', text: 'You walk off the ship in Nassau straight into the old town. Parliament Square is a two-minute walk from the port, the Straw Market is just along Bay Street, and the Queen\'s Staircase is 13 minutes away. With four hours, see the old town and have lunch. With six or more, add the flamingos, a beach or Paradise Island. Be back on board an hour before the ship sails.' },
    { type: 'h2', text: 'How long will you have in Nassau?' },
    { type: 'p', text: 'Long enough for a proper day, on most ships. Of the 155 ship calls CruiseMapper lists with times for December 2026, 142 arrive by 9 AM and 146 leave between 4 and 6 PM. Take an hour off each end, for getting ashore and for being back early, and most guests have six to eight hours on land.' },
    { type: 'h2', text: 'What can you walk to from the cruise port?' },
    {
      type: 'table',
      caption: 'From the Nassau cruise port, by the port\'s own times',
      head: ['Place', 'On foot', 'By car'],
      rows: [
        ['Parliament Square', '2 min', 'No need'],
        ['Straw Market', 'Under 5 min', 'No need'],
        ['Pompey Museum', '6 min', '4 min'],
        ['Queen\'s Staircase', '13 min', '5 min'],
        ['Junkanoo Beach', '13 min', '5 min'],
        ['National Art Gallery', '15 min', '6 min'],
        ['The Fish Fry, Arawak Cay', '30 min', '10 min'],
        ['Fort Charlotte', '30 min', '8 min'],
        ['Ardastra Gardens (flamingos)', '35 min', '8 min'],
        ['Paradise Island, by the bridge', '45 min', '10 min'],
      ],
    },
    { type: 'p', text: 'Prices and opening hours for each are in [things to see in Nassau](/blog/things-to-see-in-nassau). At the port itself are the Junkanoo museum, some sixty shops and a pharmacy.' },
    { type: 'h2', text: 'Four hours: the old town and lunch' },
    {
      type: 'list',
      items: [
        'Start at the Queen\'s Staircase, before the streets fill and the sun is high.',
        'Walk back down to Parliament Square and its pink government buildings.',
        'Choose one museum: Pompey for the island\'s hardest history, Pirates of Nassau with children.',
        'Finish at the Straw Market on Bay Street, then lunch a few steps from the ship.',
      ],
    },
    { type: 'p', text: `If you would rather be driven, our ${tourLink(CITY)} picks you up at the port and covers the staircase, Fort Charlotte and Parliament Square in ${tourHours(CITY)}, then follows the sea to Cable Beach or crosses to Paradise Island. That leaves you time for lunch and the market.` },
    { type: 'h2', text: 'Six hours: add the flamingos and the Fish Fry' },
    { type: 'p', text: `Ardastra Gardens and the Fish Fry are half a mile apart, west of downtown, and about ten minutes from the port by car. See a flamingo show in the late morning and eat afterward. [Our guide to the two](/blog/nassau-fish-fry-and-flamingos) has the show times and what to order. The ${tourLink(FLAMINGOS)} puts them together with the old town in ${tourHours(FLAMINGOS)}, so it suits a ship that is in port all day.` },
    { type: 'h2', text: 'Eight hours: a beach, or a day of your own' },
    { type: 'p', text: `A full day is enough for a beach and a look at the town. Love Beach in the west is the quiet one, with a reef to snorkel. Cabbage Beach on Paradise Island is two miles of white sand. For Atlantis and its water park you need a day pass, sold in limited numbers, so buy it before you sail. With our ${tourLink(DRIVER)} you choose the stops for ${inWords(tourHourCount(DRIVER))} hours and your driver waits at each one.` },
    { type: 'h2', text: 'Which tours meet you at the port?' },
    {
      type: 'table',
      caption: 'Our private tours from the Nassau cruise port',
      head: ['Tour', 'Length', 'Price'],
      rows: ALL.map((id) => [tourLink(id), tourHours(id).replace(/^about /, ''), blogFrom(id)]),
    },
    { type: 'p', text: 'Each one is private: your group, your own car or van, and a local driver who shows you around. Pickup is at the cruise port and your driver brings you back to it. Entry fees, lunch and a tip are extra. Put your ship and its all-aboard time in the note when you book, and the driver plans around it.' },
    { type: 'h2', text: 'When should you be back at the ship?' },
    { type: 'p', text: 'Plan on an hour before it sails. Norwegian makes that a rule, and warns that the time on board may not match the time in port, so go by the ship\'s clock. Nassau\'s traffic is heavy, so do the far stops first and leave the old town for last, when you can walk back.' },
    {
      type: 'faq',
      items: [
        {
          q: 'How much is a taxi from the cruise port to Atlantis or Cable Beach?',
          a: `By law, ${usd(taxiBetween('cruise-port', 'paradise-island'))} for two people to Paradise Island, plus the ${usd(TAXI.bridgeToll)} toll, and ${usd(taxiBetween('cruise-port', 'cable-beach'))} for two to Cable Beach. The taxi stand is in the port's Arrivals Plaza.`,
        },
        {
          q: 'What is open in Nassau on a Sunday?',
          a: 'The Straw Market, Ardastra Gardens, the National Art Gallery, the Junkanoo museum at the port and John Watling\'s Distillery. The Pompey Museum is closed on Sundays, and very few buses run.',
        },
        {
          q: 'Is Nassau safe for cruise passengers?',
          a: 'The port says yes, with police posted there and downtown, and asks you to mind your valuables as you would in any city. The Canadian government tells its travelers to take a high degree of caution in Nassau because of crime, most of it outside the tourist areas after dark. So stay on the busy streets, use licensed taxis and tours, and keep away from empty beaches.',
        },
      ],
    },
    sources(
      SOURCE.portSights, SOURCE.port, SOURCE.portServices, SOURCE.portFaqs, SOURCE.shipTimes, SOURCE.norwegian, SOURCE.atlantisDay, SOURCE.zoneFares, SOURCE.canada,
      { label: 'Nassau & Paradise Island Promotion Board: Love Beach', url: 'https://www.nassauparadiseisland.com/experiences/beaches/love-beach' },
      { label: 'Nassau & Paradise Island Promotion Board: Cabbage Beach', url: 'https://www.nassauparadiseisland.com/experiences/beaches/cabbage-beach' },
    ),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* The sights                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

const SIGHTS = guide('sights', {
  slug: 'things-to-see-in-nassau',
  title: 'Things to see in Nassau: what is open, and what it costs',
  seoTitle: 'Things to See in Nassau: Sights, Hours and Prices',
  category: 'Culture',
  excerpt: 'The Queen\'s Staircase, Fort Charlotte, Parliament Square, the museums and the rum: prices, opening hours and what is closed, all read from official pages.',
  relatedSlugs: ['one-day-in-nassau-from-a-cruise-ship', 'nassau-fish-fry-and-flamingos', 'getting-around-nassau'],
  body: [
    { type: 'p', text: 'Old Nassau is small, and its best sights are cheap or free. See the Queen\'s Staircase, Parliament Square and the Straw Market for nothing, add Fort Charlotte for US$5, and pick one museum. On foot that is half a day. With a driver it is about two hours.' },
    {
      type: 'table',
      caption: 'Nassau\'s sights: price and hours',
      head: ['Sight', 'Adult price', 'Open'],
      rows: [
        ['Queen\'s Staircase', 'Free', 'Any time; see below'],
        ['Parliament Square', 'Free', 'From outside, any time'],
        ['Straw Market', 'Free', 'Every day, from the morning'],
        ['Fort Charlotte', 'US$5', 'Daily; go between 9 AM and 3 PM'],
        ['Fort Montagu', 'Not listed', 'Daily, 8 AM to 3 PM'],
        ['Pompey Museum', 'Not listed', 'Mon to Sat, 9:30 AM to 4:30 PM'],
        ['Pirates of Nassau', 'US$14', 'Mon to Fri, 9 to 5; weekends, 9 to 3'],
        ['National Art Gallery', 'US$10', 'Tue to Sun, 10 AM to 5 PM'],
        ['Junkanoo museum', 'US$20 plus tax', 'Daily, 8 AM to 4 PM'],
        ['John Watling\'s Distillery', 'Free', 'Daily, 10 AM to 6 PM'],
        ['Ardastra Gardens', 'US$35', 'Daily, 9:30 AM to 4 PM'],
      ],
    },
    { type: 'p', text: 'We read every one of these on December 20, 2026. Hours change on public holidays, and the art gallery, the Pompey Museum and the distillery close on them, so look again before you go.' },
    { type: 'h2', text: 'Is the Queen\'s Staircase open?' },
    { type: 'p', text: 'Almost certainly, though you may read otherwise. The tourism board\'s page on the forts still carries a notice that the staircase is closed while the water tower above it is repaired. Its own guide to downtown, from March 2026, tells visitors to climb it, and people were posting about doing so right through the fall. It is free, and you can see it from the bottom.' },
    { type: 'p', text: 'It is worth the walk. Enslaved people cut this passage by hand through solid limestone in 1793 and 1794, to give the fort above a direct way down to the town. It is still called the 66 Steps, though 65 show today, and they climb between walls about 100 feet high, hung with green. It was restored in 2024. Come early, when it is cool and quiet.' },
    { type: 'h2', text: 'Which fort should you visit?' },
    { type: 'p', text: 'Fort Charlotte. It is the biggest, built by Lord Dunmore from 1788, with a dry moat, dungeons, underground passages and 42 cannons that were never fired in anger. Entry is US$5, US$3 for seniors and US$2 for children under 12, and the people who show you around work for tips. On Wednesdays and Fridays there is a living history show from 11:30 AM, which ends with a cannon at noon. We found three different closing times for it, which is why the table says to come before 3 PM.' },
    { type: 'p', text: 'Fort Fincastle, above the staircase, is shaped like a paddle steamer, and closed in March 2025 for repairs to the water tower beside it. The work was due to end in January 2026, but we found no word that the fort has reopened, and the tourism board still lists it as closed. Expect to see it from outside. Fort Montagu, the oldest still standing, is on the water east of town, beside a small beach.' },
    { type: 'h2', text: 'Which museum is worth an hour?' },
    {
      type: 'list',
      items: [
        'The Pompey Museum of Slavery and Emancipation is in Vendue House on Bay Street, where enslaved people were once sold. It is the one to see if you see only one.',
        'The National Art Gallery of The Bahamas fills a restored mansion from the 1860s. Children under 12 go free.',
        'Pirates of Nassau is a walk through a pirate ship and the town it came from, and takes about half an hour. Children from 4 to 17 pay US$7, by its own site, piratesofnassau.com.',
        'The Bahamas Museum of Junkanoo, at the cruise port, puts you in a costume with a drum in your hands. The US$20 visit lasts 45 minutes.',
      ],
    },
    { type: 'p', text: 'Around the corner from the art gallery is John Watling\'s, a rum distillery in an estate house of 1789. The walk-in tour is free and the tastings are not. The Graycliff Heritage Museum, close by, is shut for renovation.' },
    { type: 'h2', text: 'What is there at Parliament Square and the Straw Market?' },
    { type: 'p', text: 'Parliament Square is a set of pink buildings, put up by Loyalists who came from North Carolina after the American Revolution, around a marble statue of Queen Victoria. When the House of Assembly is sitting you can watch from its gallery. Up the hill, Government House is just as pink, and best seen from the gate. The Straw Market on Bay Street is hats, bags, carvings and good-natured bargaining: ask the price, offer a little less, and keep smiling.' },
    { type: 'h2', text: 'What is there beyond the old town?' },
    { type: 'p', text: 'The marching flamingos at Ardastra Gardens and lunch at Arawak Cay, which have [a guide of their own](/blog/nassau-fish-fry-and-flamingos). Two gardens run by the Bahamas National Trust, at US$15 each: the Retreat, 11 acres of rare palms in the middle of Nassau, open on weekdays, and Primeval Forest in the southwest, with boardwalks over deep limestone caverns, open on Wednesdays and from Friday to Sunday. At the island\'s western tip, Clifton Heritage National Park has plantation ruins and a beach. All but the Retreat need a car or a driver.' },
    { type: 'h2', text: 'How do you see it in one go?' },
    { type: 'p', text: `Our ${tourLink(CITY)} links the staircase, Fort Charlotte, Parliament Square and the Straw Market in ${tourHours(CITY)}, with your own driver and the sea road or the bridge to finish. It is ${blogFrom(CITY)}, with pickup at your hotel or the cruise port. The entry fee at Fort Charlotte is yours to pay at the gate.` },
    {
      type: 'faq',
      items: [
        {
          q: 'How long do you need to see old Nassau?',
          a: 'Half a day on foot with one museum, or about two hours by car with stops. The whole of the old town is inside a 15-minute walk of the cruise port.',
        },
        {
          q: 'What can you do in Nassau when it rains?',
          a: 'The museums, the art gallery, the distillery and the covered Straw Market. Showers here are usually heavy and short, so an hour indoors is often enough.',
        },
        {
          q: 'What is closed on a Monday?',
          a: 'The National Art Gallery. The Pompey Museum is open on Mondays and closed on Sundays, so the two make a good pair from Tuesday to Saturday.',
        },
      ],
    },
    sources(
      SOURCE.boardForts, SOURCE.boardStaircase, SOURCE.boardDowntown,
      { label: 'Wanderlog: visitors on the Queen\'s Staircase, to November 2026', url: 'https://wanderlog.com/place/details/3291/queens-staircase' },
      { label: 'The Tribune, December 2025: the repairs at Fort Fincastle and the water tower', url: 'https://www.tribune242.com/news/2025/dec/19/fort-fincastle-water-tower-renovations-to-wrap-up-in-january/' },
      { label: 'Ministry of Tourism: Fort Fincastle', url: 'https://www.bahamas.com/natural-wonders/fort-fincastle' },
      { label: 'Ministry of Tourism: Fort Charlotte', url: 'https://www.bahamas.com/natural-wonders/fort-charlotte' },
      { label: 'Ministry of Tourism: Fort Montagu', url: 'https://www.bahamas.com/plan-your-trip/things-to-do/fort-montagu' },
      { label: 'Ministry of Tourism: the Pompey Museum', url: 'https://www.bahamas.com/plan-your-trip/things-to-do/pompey-museum-of-slavery-emancipation-at-vendue-house' },
      { label: 'Ministry of Tourism: Pirates of Nassau', url: 'https://www.bahamas.com/plan-your-trip/things-to-do/pirates-of-nassau-museum' },
      { label: 'National Art Gallery of The Bahamas: hours and admission', url: 'https://nagb.org.bs/admission/' },
      { label: 'Bahamas Museum of Junkanoo: hours and questions', url: 'https://www.bahamasmuseumofjunkanoo.com/junkanoo-museum-faqs/' },
      { label: 'Bahamas Museum of Junkanoo: tickets and what each includes', url: 'https://www.bahamasmuseumofjunkanoo.com/junkanoo-pricing/' },
      SOURCE.watlings, SOURCE.ardastra,
      { label: 'Nassau & Paradise Island Promotion Board: Parliament Square', url: 'https://www.nassauparadiseisland.com/experiences/historic-landmarks/tour-parliament-square' },
      { label: 'Bahamas National Trust: the Retreat Garden', url: 'https://bnt.bs/explore/new-providence/the-retreat/' },
      { label: 'Bahamas National Trust: Primeval Forest', url: 'https://bnt.bs/explore/new-providence/primeval-forest-national-park/' },
      { label: 'Clifton Heritage National Park', url: 'https://www.cliftonheritageauthority.com/' },
      SOURCE.portSights,
    ),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* The Fish Fry and the flamingos                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

const FISH_FRY = guide('fishFry', {
  slug: 'nassau-fish-fry-and-flamingos',
  title: 'Nassau\'s Fish Fry and the marching flamingos, in one outing',
  seoTitle: 'Nassau Fish Fry and Flamingos: Times and Prices',
  category: 'Food',
  excerpt: 'When the flamingos march at Ardastra Gardens, what to order at the Fish Fry on Arawak Cay, what both cost, and how to fit the two into one easy half day.',
  relatedSlugs: ['things-to-see-in-nassau', 'one-day-in-nassau-from-a-cruise-ship', 'getting-around-nassau'],
  body: [
    { type: 'p', text: 'The flamingos march at 11 AM, 1:30 PM and 3 PM at Ardastra Gardens, where entry is US$35, or US$25 for children from 4 to 12. The Fish Fry at Arawak Cay is half a mile down the road, so the easy plan is the 11 AM show and then lunch. Allow about three hours for both, plus the drive.' },
    { type: 'h2', text: 'What time do the flamingos march?' },
    {
      type: 'table',
      caption: 'A day at Ardastra Gardens, by its own schedule',
      head: ['Time', 'What happens'],
      rows: [
        ['9:30 AM', 'The gardens open'],
        ['10:30 AM', 'Keeper talk'],
        ['11 AM', 'Flamingo show'],
        ['11:30 AM', 'Tortoises, US$5 extra'],
        ['1:30 PM', 'Flamingo show'],
        ['2 PM', 'Keeper talk'],
        ['2:30 PM', 'Rabbit feeding, US$5 extra'],
        ['3 PM', 'Flamingo show, and last entry'],
        ['4 PM', 'The gardens close'],
      ],
    },
    { type: 'p', text: 'Check before you go. Another page on the gardens\' own site gives only 11:30 AM and 1:30 PM, so 1:30 PM is the show both agree on, and older guides print other times again. The gardens are closed on December 25 and 26 and on January 1. Everyone signs a waiver to go in, and you can print it and fill it in beforehand.' },
    { type: 'h2', text: 'What is the flamingo show like?' },
    { type: 'p', text: 'Short, close and a little absurd. A keeper calls the steps and a flock of Caribbean flamingos, the national bird, parades past in a tight pink line, turning together on command. The flock came here in the late 1950s, when flamingos in the wild had fallen so low that the gardens set out to breed them, and the birds learned to march along the way. The rest of the place is four acres of tropical garden with parrots, tortoises, boas and other animals, more than 130 in all, many of them rescued. An hour and a half is plenty.' },
    { type: 'h2', text: 'What should you order at the Fish Fry?' },
    { type: 'p', text: 'The Fish Fry is a row of bright stalls and small restaurants on Arawak Cay, a strip of land made from sand dredged out of the harbor in 1969. Most serve the same dishes, so walk the row once and then choose.' },
    {
      type: 'table',
      caption: 'What to order at the Fish Fry',
      head: ['Dish', 'What it is'],
      rows: [
        ['Conch salad', 'Raw conch chopped in front of you with tomato, onion, sweet pepper, lime and orange'],
        ['Cracked conch', 'Conch beaten tender, battered and fried'],
        ['Conch fritters', 'Golden, crisp and easy to share'],
        ['Fried snapper', 'The whole fish, usually with plantain'],
        ['Peas n\' rice', 'Rice with pigeon peas, the side for everything'],
        ['Baked macaroni', 'Firm enough to cut in squares, with a little pepper'],
        ['Guava duff', 'Guava rolled in soft dough, with a sweet sauce'],
        ['Sky Juice', 'Gin, coconut water and condensed milk. Stronger than it tastes'],
        ['Switcha', 'Limeade, for the driver and the children'],
      ],
    },
    { type: 'p', text: 'New to conch? Start with fritters. It is a large sea snail, mild and a little chewy, and the salad is raw, like ceviche. Crawfish, the local lobster, is in season from August 1 to March 31. Nassau grouper is a protected fish with a closed season from December 1 to February 28, so leave it off your order then.' },
    { type: 'h2', text: 'What does lunch cost?' },
    { type: 'p', text: 'As a guide, Twin Brothers on Arawak Cay lists conch fritters at US$10, conch salad at US$18, cracked conch at US$27 and daiquiris from US$12. A 15% service charge and 10% tax are added at the end, so cracked conch and a daiquiri come to about US$49. It opens every day from 11 AM to 9 PM and takes cards. At a smaller stall, carry cash.' },
    { type: 'h2', text: 'How do you fit both into half a day?' },
    {
      type: 'list',
      items: [
        '10:30 AM: arrive at Ardastra and see the birds and animals while it is cool.',
        '11 AM: the first flamingo show.',
        'About noon: over to Arawak Cay for lunch, ten minutes on foot or two by car.',
        'By 1:30 PM: done, with the afternoon free. Fort Charlotte is on the hill just behind.',
      ],
    },
    { type: 'p', text: 'Want the local version? Come on a Sunday evening, when most of the crowd is Bahamian. Take a taxi home, because the buses stop early and hardly run on Sundays.' },
    { type: 'h2', text: 'How do you get there?' },
    { type: 'p', text: `From the cruise port it is ten minutes by taxi or half an hour on foot, along the water. The number 10 jitney, the bus to Cable Beach, passes Arawak Cay by day for US$1.50. Or let someone else watch the clock: our ${tourLink(FLAMINGOS)} is ${tourHours(FLAMINGOS)} with your own driver, timed to a flamingo show, with lunch at the Fish Fry and the sights of old Nassau around them. It is ${blogPrice(FLAMINGOS, 1)} ${blogUnit(FLAMINGOS)}. Entry to the gardens and lunch are extra, and if a show is off, your driver offers another stop.` },
    {
      type: 'faq',
      items: [
        {
          q: 'Are there flamingos anywhere else in Nassau?',
          a: 'Baha Mar keeps a flock on Cable Beach, with a small-group visit at 10 AM, 1:15 PM and 4:15 PM. Places are limited, so ask the resort first. The march is Ardastra\'s own.',
        },
        {
          q: 'Is the Fish Fry good for children?',
          a: 'Yes, at lunchtime. It is open-air and relaxed, there is fried chicken and macaroni for anyone who will not try conch, and the flamingos are the bribe.',
        },
        {
          q: 'Is the Fish Fry open every day?',
          a: 'The row is, though each stall keeps its own hours. Lunchtime is safe, and Sunday evening is the busiest.',
        },
      ],
    },
    sources(
      SOURCE.ardastra, SOURCE.ardastraShows,
      { label: 'Ardastra Gardens: the Flamingo Project', url: 'https://ardastra.com/conservation/' },
      SOURCE.boardFishFry,
      { label: 'Ministry of Tourism: the Fish Fry at Arawak Cay', url: 'https://www.bahamas.com/plan-your-trip/restaurants/fish-fry-arawak-cay' },
      { label: 'Twin Brothers, Arawak Cay: menu and hours', url: 'https://twinbrothersbahamas.com/' },
      { label: 'Nassau & Paradise Island Promotion Board: where to eat conch', url: 'https://www.nassauparadiseisland.com/blog/where-to-eat-conch-in-nassau-paradise-island' },
      { label: 'Nassau & Paradise Island Promotion Board: Bahamian dishes to try', url: 'https://www.nassauparadiseisland.com/blog/authentic-bahamian-food-must-try-dishes-in-nassau-paradise-island' },
      { label: 'Government of The Bahamas: the crawfish season', url: 'https://www.bahamastradeinfo.gov.bs/crawfish-season-opens-august-1st/' },
      { label: 'Perry Institute: the Nassau grouper closed season', url: 'https://www.perryinstitute.org/nassau-grouper-closed-season/' },
      { label: 'Nassau & Paradise Island Promotion Board: flamingos at Baha Mar', url: 'https://www.nassauparadiseisland.com/experiences/flamingo-meet-greet' },
      SOURCE.portSights, SOURCE.jitneyFare,
    ),
  ],
})

/* ------------------------------------------------------------------------------------------------------------------ */
/* The cards and the list                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

checkSays()

/** The guides that end on one tour. A guide never sells a paused tour: its page takes no bookings. */
export const BLOG_TOUR_CARDS: Readonly<Record<string, number>> = {
  [CRUISE_DAY.slug]: CITY,
  [SIGHTS.slug]: CITY,
  [FISH_FRY.slug]: FLAMINGOS,
  'getting-around-nassau': DRIVER,
}
for (const [slug, id] of Object.entries(BLOG_TOUR_CARDS)) {
  if (isTourPaused(id)) throw new Error(`The card on /blog/${slug} sells tour ${id}, which is paused (lib/tour-pause)`)
}

export const TOUR_POSTS: BlogPost[] = [CRUISE_DAY, SIGHTS, FISH_FRY]
