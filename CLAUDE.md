# MAPL Tours Bahamas: project notes

Private airport rides and private tours in Nassau and on Paradise Island, booked and paid online. The third of the family, after MAPL Tours Jamaica (mapltours.com) and MAPL Tours Dominican Republic (mapltoursdr.com).

The owner, Dec 20 2026: "we need to make a MAPL Tours Bahamas. Create the logo. This is the partner we are working with in the Bahamas https://www.jermainestaxiandtours.com/, use his tour and transfer prices. Make sure everything is branded for this site. Create the project on a different project on this computer, mapltours-bahamas", then "feel free to use youtube video, we will get permissions after".

**Where it stands (Dec 20 2026):** built and tested on this machine only. No GitHub repository, no Netlify site, no database, no accounts, no domain. `GO-LIVE.md` is the order to do them in, and `.env.example` every setting. `.env.local` holds placeholders that reach nothing.

## Where this came from

- Forked from `../mapltours-do` at 83a3fd8 on Dec 20 2026 with `git archive` (committed files only: no keys). Left out on purpose: that site's photos, films, partner files and Jamaica's reference notes.
- **The engineering rules are the family's.** Before touching a checkout, the Stripe webhook, a refund, a payout, an email or a booking's times, read the matching part of `../mapltours-do/CLAUDE.md`: it holds the reasons, and the tests here hold the rules. `tests/unit` is the same suite on this site's data, with made-up tours and regions where this site has none of a kind (`checkout-paths.spec.ts`).
- **Never a sister site's account, key, id, database or address**, and never a change in `../mapltours` or `../mapltours-do` for this site's sake. `no-sister-copy`, `no-sister-endpoints` and `region.spec` refuse their names, ids and addresses in shipped code. The brand line "the sister of MAPL Tours Jamaica and MAPL Tours Dominican Republic" is the one mention, on About, Careers, Partner, Press and llms.txt.

## The domain is a stand-in

`lib/region.ts` `SITE_HOST` is `mapltoursbahamas.com`. Nobody has registered it, or looked up whether it is free. Change it there alone; the code reads it everywhere (`lib/site-origin`, `lib/seo-copy`, the emails, the scripts). `lib/partner-status.json` `domain.confirmed` stays false until it is ours, and the deploy guard refuses to publish before that: a sister site once ran a week on a domain nobody had bought, and every sign-in and email pointed at nothing.

## The partner: Jermaine's Taxi & Tours

- One partner drives the rides and runs the tours: a Nassau taxi and tour operator. What his own page says is in `docs/partners/jermaine-site.json`, word for word, with a `questions` list of everything nobody has confirmed.
- **He is never named to a guest**: pages, emails, llms.txt and the agent tools say "our local partner" or "your driver".
- **Never claim what he has not said**: air conditioning, WiFi, water on board, child seats, a name sign, a separate guide, languages. The driver "waits at arrivals with your name".
- **His rates are samples until he agrees them** (`lib/partner-status.json` `rates`). He has not been written to.

### Rides

| Area | He is paid, for two | Each extra guest | Where the fare comes from |
| --- | --- | --- | --- |
| Paradise Island | $50 (his $48 and the $2 bridge toll) | $4 | his page |
| Cable Beach & Baha Mar | $22 | $4 | his page |
| Downtown Nassau | $36 | $4.40 | the government's 2024 fares |
| Nassau Cruise Port | $39 | $4.40 | the government's 2024 fares |
| Lyford Cay & Love Beach | $29 | $4.40 | the government's 2024 fares |
| South Ocean & Albany | $35 | $4.40 | the government's 2024 fares |
| Montagu & Eastern Road | $47 | $4.40 | the government's 2024 fares |

- His page quotes only the first two today; for the rest it shows the government's 2004 table, which he says his fares follow, so the card uses that table as it stands now (S.I. 14 of 2024).
- **The guest's price:** his rate, plus 15%, plus the card fee, rounded up to the dollar: `ceil((rate × 1.15 + 0.30) / 0.963)`. $22 is $27, $50 is $61.
- **A fare covers 1 or 2 guests and each one after adds $4 to $6**, up to 7 (`INCLUDED_PASSENGERS`, `extraGuestWords`). Never "per vehicle", never "1 to 4": those are the sisters'.
- **A round trip is two rides**, with no discount (`ROUND_TRIP_DISCOUNT` 0): he quotes none. It can come to a dollar or two less than two bookings (up to $2), because the card's fixed fee is charged once, and the site never calls that a saving.
- Children under three travel free and are left out of the count (the law's rule). Extra luggage is paid to the driver.

### Tours

| Id | Tour | He is paid | For up to | The guest pays | Each guest after |
| --- | --- | --- | --- | --- | --- |
| 201 | Nassau Sightseeing Tour, 2 hours | $150 | 5 | $180 | he charges $30 |
| 202 | Nassau Tour with Flamingos & Fish Fry, 5 hours | $250 | 7 | $299 | he charges $30 |
| 203 | Private Driver for Half a Day, 4 hours | $200 | 7 | $240 | he charges $30 |

- His page prices a tour at $30 a person for five or more. A smaller party pays the price of five. The longer tour and the half day have no price on his page: they use his "$50 per hour" for a car or small van. The reasoning for each is in `docs/partners/jermaine-catalogue-plan.json` `basis`.
- Entry fees, meals and tips are not included, and every tour says so.
- **His page is out of date in places**, so the copy follows the sights' own pages: Ardastra Gardens' flamingos march at 11:30 AM and 1:30 PM (his page says 10:30), and Fort Fincastle and the water tower have been closed for rebuilding since March 2025.

### The law on taxi fares

A taxi's fare in The Bahamas is set by law, as a maximum (Road Traffic (Taxi-Cab) (New Providence Zone Fares) (Amendment) Regulations 2024, S.I. 14; S.I. 15 for the hourly rate). Our price is higher than that maximum because it carries the booking service and the card fee on top of what the driver is paid. Whether a company selling a pre-booked ride may do that, and what licence it needs, is for a lawyer there (`GO-LIVE.md`). The journal prints the legal fares beside ours.

## The clock

Nassau keeps daylight saving: UTC-5 in winter, UTC-4 in summer. The sisters' islands do not, and their code held one offset. Here **every conversion goes through `lib/local-time.ts`**, which asks the time-zone database moment by moment, and `region.spec` refuses a typed offset anywhere. A ride's times are stored as Nassau's wall clock with a Z, and read back as written; a payment, an email or a change is a real instant, told with `TIME_LABEL` ("Nassau time"). The daily jobs (`netlify/functions`) run on UTC, so each is set to the hour that suits both halves of the year, or runs hourly and asks the clock (`cron-clock.spec`).

## One airport, seven areas, two islands

- **One airport**, Lynden Pindling (NAS). `lib/airports.ts` keeps the family's table, so a second is a row, and everything that offers a choice of airports offers none while there is one (`MANY_AIRPORTS`).
- **The card is built, not typed:** `scripts/build-ride-card.mts` writes `lib/ride-card.json`, `lib/transfer-points.json` and their provenance from `docs/partners/nassau-fares.json`, `nassau-hotels.json` and OSRM over Geofabrik's Bahamas extract (the tools and commands are in its header). 46 rows: 39 hotels, the cruise port, and an "Other hotel or villa" for each area but the port. A zone is `NAS:<area>`; a destination id is the hotel's own.
- **Drives are printed with room for traffic:** the shortest routed drive to the longest times 1.4, rounded out to five minutes.
- **The pickup for the flight home** leaves 3 hours at the airport, because flights to the United States clear US customs in Nassau before boarding, plus the drive, to the next quarter hour, and never under 3½ hours: 3 h 45 from Paradise Island and Montagu, 3 h 30 from the rest (`lib/booking-window`).
- **A villa is priced as the nearest hotel on its own side of the harbour** (`lib/road-islands`, `lib/unlisted-place-server`). 500 metres of water separate East Bay Street from Atlantis, so a plain distance charged the bridge to people who never cross it. A cay with no road (Blue Lagoon Island, Rose Island) is never sold as a ride, however near.
- **The search** (`searchDestinations`) knows the five Atlantis hotels, former names (Sandals Royal Bahamian, the Hilton), and that "a villa in Cable Beach" is that area's "Other" row. Another island or another country's resort of the same brand finds nothing. "Hotel" with a place ("hotel paradise island") lists that place's hotels: the word stands in every "Other hotel or villa" row's name and almost no hotel's, so it found that row alone. The cays off Nassau (Salt Cay, Rose Island and the rest) are refused for a tour pickup: no road reaches them.
- The area pages (`/transfers/to/<area>`) draw a real map: `lib/nassau-map.ts`, built by `scripts/build-area-map.mjs` from OpenStreetMap and OSRM.

## The brand

- **The logo** is the family's coach, repainted for The Bahamas, with BAHAMAS under MAPL TOURS. Built from `scripts/brand/` (`logo.mjs`, `favicon.mjs`), never edited by hand; the files are `public/mapl-logo*.svg`, `public/brand/*`, `app/icon.svg`, `app/apple-icon.png`, `app/favicon.ico` and the email plates.
- **Colours** come from the flag and live in `app/globals.css`, held to the logo by `brand-colors.spec`: aqua `#00778B`, gold `#FFC72C`, deep aqua `#005566`, dark ground `#02242C`.
  - The one action is gold with dark ink `#10262B`. **Never white words on gold, and never gold words, links or rings on white** (1.6:1).
  - Words and links on light are deep aqua; on dark, `#5FD3E0`. The focus ring is aqua on light and that same light aqua on dark. Green is for success alone.
  - The payment step keeps its near-black, as the family's does.
- **Never change the Stripe panels** (`StripePaymentPanel.tsx`, `DeferredPaymentPanel.tsx`). One string in the second differs from the sister's: the business name it gives Stripe.
- The brand in full, always: "MAPL Tours Bahamas". The country is "The Bahamas", with its article.

## Photos and films

Every file under `public/media/partners` is recorded in `lib/partner-media.json` with where it came from, who owns it, its licence, and what was done to it. The deploy guard refuses a file that is unlisted or not `granted`. `lib/images.ts` names every photo the pages use; the catalogue's `photo`, `story` and `video` are in the plan file.

- **Films cut from YouTube are used on the owner's word and are `pending`**: each channel's written permission is still to be asked for, one by one (`GO-LIVE.md` lists them).
- A source film serves one tour only, a clip is one continuous take, and no second of film is used twice.
- No crop a page makes may cut a face.
- **A photo under Creative Commons Attribution carries a `credit`** (title, maker, licence, source, what we changed), and `/credits` ("Photo credits", in every footer, out of search results) is drawn straight from those records (`lib/photo-credits`, `photo-credits.spec`). No share-alike, non-commercial or no-derivatives licence is used.
- **Never replace a file under its own name**: `/media` is cached for a year. A changed picture takes a new name.
- The share cards (`/og/...`) are drawn at build time and **never show a price**, in words or alt text.

## Words

- No em or en dashes as punctuation, American spelling, drivers "pick you up". Prices always from a helper, never typed.
- The journal (`lib/blog-posts-*.ts`) is ten guides to Nassau, every outside fact read from the page in its `sources` block, every price from `lib/blog-prices`.
- Seven languages (`lib/i18n.ts`), keyed by the English string.
- Reviews: none. `lib/partner-reviews.ts` is empty until we hold reviews we may quote, and every band that would show them is not drawn.

## After a payment

- `lib/payments-ready` refuses every checkout in production until `STRIPE_WEBHOOK_SECRET` and `RESEND_API_KEY` are set.
- **No default driver** (`lib/dispatch` `DEFAULT_DRIVER` is null): nobody has been confirmed to drive every ride, and a name typed there reaches a guest as the person meeting them. A paid ride waits for dispatch to name one; the guest is told the details follow. The day-of email waits too, but not for ever: six hours before the ride (or from 8 PM the evening before an early one) it goes without a name, says we are confirming who drives, and records `dayof_<leg>_no_driver`, so the dispatch desk asks for a driver update (`lib/dayof-rules` `sendsWithoutDriver`, `dayof-no-driver.spec`).
- **The guest's own account page shows the driver** once all four details are saved (name, phone, vehicle, plate): the name, the vehicle and the plate at once, the driver's own number only once an email or a message has given it (`lib/driver-update` `toldBefore`). A confirmation ticked by hand on the dispatch desk records whoever it named (`CONFIRMED_DRIVER_KEY`), so a later update knows whether it introduces a driver or replaces one (`profile-driver.spec`). The sister code waited for two steps the desk counts as done by itself, so its guests never saw a driver there.
- Gift cards are `bs_gift_card` in Stripe's metadata, so a sister's webhook never takes one for its own, should the sites ever share an account.
- The partner's inboxes (`DRIVER_NOTIFY_EMAIL`, `TOUR_OPERATOR_EMAIL`) are set on Netlify for production only, so nothing tried on this machine reaches him.

## Off, or not here yet

Each is off by a constant or a missing id, never by deleted code: Google sign-in (`GOOGLE_SIGN_IN_CLIENT_ID` null, so its buttons are not drawn), every analytics tag (`ANALYTICS` nulls), social accounts and listings (`SOCIAL_LINKS`, `TRIPADVISOR_LISTING`, `GOOGLE_BUSINESS_PROFILE`), the welcome pop-up, the trip tips, the tour suggestion, payouts and referral payouts, the AI payment tool, the MCP registry key, the clip copies job (`lib/clip-copies` trusts no repository), and the day planner's food stops.

## Working here

- `npx next dev -p 3000`; one dev server per folder. `npx vitest run` (about ten seconds). `npx tsc --noEmit -p .` before calling anything done.
- Look at a change at 390 and 1440 before saying it works, in Chrome and in Apple's own WebKit (`scripts/safari-shots.swift`; Playwright's WebKit draws blurred labels as holes).
- A dev server run on a copy of this folder kept by rsync served the browser an old build of a changed page (a hydration error, the old words on screen) while the server's HTML was new. Restart it, with its `.next` cleared, before trusting what a browser shows.
- Anything tried against a real database uses `@example.com` addresses, then `node scripts/purge-test-bookings.mjs`.

## Not decided yet (the owner's)

1. Everything in `docs/partners/jermaine-site.json` `questions`, first of all his Cable Beach fare and what each extra passenger costs.
2. The domain, and the legal company behind the site: the Terms, the Privacy Policy and the waiver still name a company registered in Jamaica, its law and its courts, and the waiver lists activities not sold here.
3. How he is paid, and what that costs. The prices carry nothing for it.
4. Which Stripe account. The sisters share one.
