# MAPL Tours Bahamas: going live

What has to be true before this site can take a booking, in order. Nothing here was done on Dec 20 2026, when the site was built and tested on one Mac; each step says what has been done since. Every account below is this site's own, never a sister site's.

Three things stop a deploy by design, whatever else is ready (`scripts/check-partner-media.mjs`), all three cleared on Dec 22 2026: a domain nobody has confirmed, rates our partner has not agreed, and any photo or film without its owner's permission on record. Clear them by recording what is true, never by editing the check.

## 1. The domain

1. Done Dec 22 2026: `mapltoursbahamas.com`, registered by the owner (GoDaddy the registrar on record, renewal due Dec 22 2028). To move to another, change `SITE_HOST` in `lib/region.ts`, and also the address in `.env.example`, `scripts/encode-tour-clips.mjs`, `scripts/wise-webhook-subscribe.mjs`, `netlify.toml` (the Netlify address redirect) and the two legal pages (`grep -rn mapltoursbahamas.com`).
2. Its DNS is Netlify's, and it is the Netlify site's custom domain, `www` included (Dec 22 2026). Still to do: the mailbox `contact@` on it (it has no MX record yet), and the email records Resend gives (section 5, step 2).
3. `domain.confirmed` is true in `lib/partner-status.json` (Dec 22 2026).

## 2. Ask Jermaine

The prices (questions 1 to 6, and the price in 13) are agreed as they stand: the owner, Dec 22 2026, "The prices are good" (`lib/partner-status.json`). The rest are still open. These are the questions his own page leaves open (`docs/partners/jermaine-site.json` `questions`):

1. **Cable Beach:** his page says $22 for two; the government's fare has been $29 since March 2024. Which is it? At $22 the site charges a guest $27.
2. **Each extra passenger:** his rate says $4, and his two worked examples come to $4 more than that ($62 against $58, $34 against $30). $4 or $6?
3. **The other five areas:** his page shows only the 2004 fares. The site uses the government's 2024 fares: Downtown $36, cruise port $39, Lyford Cay $29, South Ocean $35, Montagu $47, and $4.40 for each extra passenger. Does he agree?
4. **A round trip:** any reduction? The site charges two rides.
5. **Tours for fewer than five:** his page prices five or more at $30 each. The site pays him the price of five, $150, for a smaller party (the guest pays $180).
6. **The longer tour** (flamingos and the Fish Fry): the site pays him $250, five hours at his $50. And half a day with a driver, $200 for four hours. Does he agree?
7. Are entry fees (Ardastra Gardens, Fort Charlotte) or lunch ever in his price? The site says they are not.
8. Which stops the two-hour tour makes, and whether guests may choose them.
9. His vehicles: how many guests and bags each takes, the largest tour group (the site sells up to 12), child seats, air conditioning. The site claims none of these.
10. Where he waits at the airport and at the cruise port, and whether he holds a sign with the guest's name.
11. How he wants to be told of a booking (his inbox), and how he wants to be paid.
12. Whether he is licensed to take pre-booked passengers sold by somebody else.
13. **The dolphins, and Lucaya National Park:** his home page suggests "the dolphin sanctuary" and Lucaya National Park as places to go, with no tour or price of his own. The site sells a ride to the dolphins at Blue Lagoon Island (tour 204: to the Paradise Island Ferry Terminal for the boat, and back when it returns) at two of his hours, $100 for up to seven (the guest pays $120). Does he agree? Lucaya is on Grand Bahama, and the site does not sell it: does he take guests there, and for what?

Then put his answers in `docs/partners/nassau-fares.json` and `jermaine-catalogue-plan.json`, run the two build scripts, and set each card to `agreed` in `lib/partner-status.json`.

## 3. Legal, with a lawyer

- **The company.** The Terms, the Privacy Policy and the checkout's terms and waiver say "MAPL Tours Limited, a company registered in Jamaica", with Jamaica's law and courts. That is the family's text, carried over: the brand, the address, the country we drive in and the facts about prices were changed, and nothing else. They need the company that sells here and its law.
- **The Privacy Policy** names Google Analytics, Hotjar, Google Ads and Meta, none of which is on yet, and says the database is in Frankfurt, where `scripts/setup-supabase.mjs` makes it in the eastern United States. Make the policy and the accounts agree.
- **The waiver** lists activities this site does not sell (cliff diving, rafting, ATVs and more) and a company, MAPL Tech, in its release. Since Dec 20 2026 the site also sells a ride to a dolphin program (tour 204, Dolphin Encounters at Blue Lagoon Island or Dolphin Cay at Atlantis): the program is the attraction's own, under its own waiver, and ours names no contact with animals. Ask whether it must.
- **Taxi fares are set by law in The Bahamas, as a maximum** (S.I. 14 and 15 of 2024). A ride here costs a guest more than that maximum, because the price carries the booking service and the card fee. Ask whether a company may sell a pre-booked ride at that price, what licence it needs, and whether VAT applies.
- `tests/unit/legal-pricing-claims.spec.ts` counts what is left of Jamaica in these pages: change it with the words.

## 4. Permissions for photos and films

`lib/partner-media.json` has every file, its source and its licence. Anything `pending` needs its owner's permission in writing, filed with the project's records, then `granted` with who and when. A YouTube channel's permission is the channel owner's, not our partner's.

Granted (21 files): stills and takes from other people's YouTube films, first used on the owner's word ("feel free to use youtube video, we will get permissions after"), then cleared: "We have received permission for all youtube video" (the owner, Dec 22 2026). Keep each channel's written permission with the project's records, outside this public repository. Each covers the named stretch on this site and in its emails:

- **Natalie Travel and Music**, film x_TUfqf-9ww: tour 201's clip, the Queen's Staircase and its waterfall (four files in `natalie-travel-and-music/shorts`). Two visitors far off at the top of the steps were painted out.
- **Adventures For Two**, film 45DbC0zSuHM: the flamingos marching at Ardastra Gardens, tour 202's clip, its card photo and circle, and two email cuts (eight files).
- **TampaAerialMedia**, film iICK9W44aCg: Goodman's Bay on Cable Beach (the Cable Beach area tile, and an email cut), Baha Mar's beach and pier (the Baha Mar guide) and the Fish Fry at Arawak Cay (its guide). A hotel's name was painted out; a bar's name, a phone number and a stallholder's face were softened.
- **Ocean shells**, film 0dV16xBz6mQ: the waterfall by the Queen's Staircase, on the guide to Nassau's sights.
- **Jenni Ramsey**, film prM0rLX9mww ("Salvador the Dolphin Encounter - Nassau Bahamas"), 159.0 to 165.3 s: tour 204's clip, the dolphins leaping at Blue Lagoon Island (four files in `jenni-ramsey/shorts`). Make sure she filmed it herself: its description does not say, and guests' dolphin films are sometimes bought from Blue Lagoon Island Photography, whose permission it would then be. If either says no, the same lagoon is in Edee Kulper's film Z2DP36wh-Wc (43.8 to 51.4 s, three leaps, nobody in frame).

If a channel says no, replace its files under new names (never under the same name: `/media` is cached for a year) and take its records out of `lib/partner-media.json`. Jermaine's own channel (JermainesTaxiAndTours) has "Above BahaMar" (yP9ERqpfCeg) and "Cable Beach Nassau Bahamas from Above and Below" (WIDdHfaJN4Y), not yet watched: his films would need only his word.

Granted already: the Wikimedia Commons photos, and the six dish photos of "A Taste of Nassau" from Commons, Flickr and the WordPress Photo Directory, each under its own licence and named on `/credits` (a CC BY licence asks for the maker, the licence and our changes, so keep that page and its footer link). Two of them, the Lyford Cay and the Clifton aerials (the Lyford Cay and South Ocean area tiles), say on Commons that they are stills of the YouTube film 60HSJf6jggU under YouTube's Creative Commons licence, and no Commons reviewer has confirmed it: read the film's licence line, and replace the two tiles if it is not CC BY.

Ask Jermaine too for his own photos and a phone clip of him driving, his vehicle and his guests (who agree to be shown): his own would replace other people's.

## 5. The accounts

1. **Supabase:** done Dec 22 2026. The project "MAPL Tours Bahamas" (us-east-1, the free plan) is in the free organization of the login that holds the Dominican Republic site's database (the owner: "yes, create the database in the same Supabase login", then "Do what is free and best regarding the database"). An organization of its own was tried first: the token could not make a project in it, and it may be left empty in that login's dashboard, costing nothing. `node scripts/setup-supabase.mjs`, with the login's access token in `.env.local` as `SUPABASE_ACCESS_TOKEN`, made the project, the tables and the sign-in settings, wrote the keys to `.env.local` without printing them, and checked everything the code uses; it is safe to run again. It finds this site's project by name and never touches a sister's, and refuses a domain not confirmed in step 1. On the free plan Supabase pauses a project after a week without enough database activity (its docs, read Dec 22 2026): once the site is live its jobs every fifteen minutes should keep it awake; until then, restore it from the dashboard if it pauses, free, within a year. The login's two free projects are both used now (paused ones do not count). Afterwards, by hand: the two database webhooks (`reward_unlocked` after insert on `user_rewards` to `/api/hooks/reward-unlocked`; `video_status` after insert or update on `user_tour_videos` to `/api/hooks/video-status`; header `x-supabase-secret` with `SUPABASE_WEBHOOK_SECRET`), your own row in `public.admins` after signing in once, and the welcome code (`BAHAMAS5`, 5%) if you want it.
2. **Resend:** verify the domain, a key for the site, and a second that can only send for Supabase's sign-in emails (`SUPABASE_SMTP_RESEND_KEY`; then run the setup script again).
3. **Stripe:** the account the sisters share (the owner, Dec 22 2026), with this site's own webhook endpoint (`/api/webhooks/stripe`: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.refunded`) and its own signing secret, and the domain registered for Apple Pay. The endpoint was made on Dec 22 2026 and points at `https://mapltoursbahamas.com/api/webhooks/stripe`, **switched off** so the account's payments are not sent to a site that is not live, on API version 2026-03-25.dahlia (the Stripe library's own; the sisters' endpoints are on 2024-11-20.acacia). Its signing secret is `STRIPE_WEBHOOK_SECRET` on Netlify and in `.env.local`. At launch, switch it on (section 7, step 2). Refunds are paid from the Stripe balance, so leave some money there: one it cannot cover waits until it can, for 45 days at most, and the guest waits with it. The site emails the office when that happens, and when a guest's bank sends a refund back. In a shared account each site ignores the others' payments (its gift cards are `bs_gift_card`).
4. **GitHub and Netlify:** a repository and a site. The repository is `mapl-tech/mapltours-bahamas`, public, first pushed on Dec 22 2026 on the owner's word, after being told what that shows. Everything in it is anyone's to read and copy: the photos, these notes and `docs/partners`, so the clips and stills cut from YouTube films (section 4), our partner's name and rates with our markup, and the fare question for the lawyer (section 3). Making it private later hides it on GitHub from then on, never the copies made before. Netlify's free plan cannot build from a private repository owned by a GitHub organization; its Pro plan can ($20 a month, its pricing page on Dec 22 2026), and a site on the free plan can be deployed from this computer with the Netlify CLI instead. The Netlify site is `mapltours-bahamas`, building `main`; its production already holds `CRON_SECRET`, `CART_REMINDER_SECRET`, `MENTIONS_SECRET` and `TRIP_TIPS_SECRET`, each random, the three Stripe values, `NEXT_PUBLIC_SITE_URL` and the four Supabase values (Dec 22 2026). Builds need a Stripe key to run at all. Set the variables in `.env.example`, production only for the secrets and our partner's inboxes.
5. **Google:** a Places key (the villa search), a sign-in client (`GOOGLE_SIGN_IN_CLIENT_ID` in `lib/region.ts`, and in Supabase), Search Console. Until the client exists the Google buttons are not drawn.
6. **Analytics**, each in `lib/region.ts` `ANALYTICS`: Tag Manager or GA4, a Meta pixel, Hotjar.
7. **Social accounts** in `lib/region.ts` `SOCIAL_LINKS`. The handle the clips show is `@mapltoursbahamas` (`SOCIAL_HANDLE`): register it, or change it. Our Google and Tripadvisor listings come after the first deploy (section 7, step 7).

## 6. Paying the partner

The prices take paying him as free. If it costs something (a bank transfer, a conversion), add it to `TRANSFER_MARGIN` and `TOUR_MARGIN` before launch. The payout job pays only a Wise account held by him: leave `WISE_PAYOUTS_ENABLED` unset until that is settled, and tick payments by hand in the admin.

The referral pages promise partners and referrers their share "into your own Wise account" in US dollars. Find out whether a business or a person in The Bahamas can hold one before the programme opens; if not, change those pages first.

## 7. The first deploy, then the money

1. `npx tsc --noEmit -p .`, `npx vitest run`, and a build, all clean. Walk the site at 390 and 1440.
   Read the six restaurants of "A Taste of Nassau" (`lib/restaurants`) against their own pages and their Google listings again, and change `checked`: a stand can close between one month and the next (Goldie's at Arawak Cay burned in November 2025).
2. In Stripe, switch on this site's webhook endpoint (it already points at the live domain; section 5, step 3). Deploy. Read `/`, `/transfers`, a hotel page, a tour, `/robots.txt`, `/sitemap.xml` and `/llms.txt` on the live domain.
3. One real ride and one real tour on your own card. Ask to cancel both, then approve one in the admin and refund the other by hand in the Stripe Dashboard, for the amount the admin shows: each should close by itself, with the guest told once. Watch the webhook, the guest's emails, his alert, and the booking in the driver portal. These are the only steps nobody could try before the real accounts existed.
   Before that, with Stripe's test keys: card 4000 0000 0000 5126 pays, and its refund fails a few minutes later (docs.stripe.com/testing). The next run of `/api/unfinished` should email the office "A refund came back".
4. The scheduled jobs one at a time, each after a dry run (`?dry=1`). `/api/unfinished` first: it runs every fifteen minutes and finishes a refund or an email that was cut off, so check in Netlify's function log that `unfinished-cron` answers 200. If it stops, nobody is told what was left undone.
5. **Name a driver on every paid ride** (the dispatch page, or the driver portal once Jermaine can sign in). No ride carries one by itself. A ride nobody is named for still gets its day-of email, six hours ahead, saying we are confirming who drives. When you know who drives every ride, set `DEFAULT_DRIVER` in `lib/dispatch.ts` and the question goes away.
6. Tell the search engines: `npx tsx scripts/indexnow-submit.mts`, and submit the sitemap in Search Console and Bing.
7. **Listings of our own: a Google Business Profile and a Tripadvisor listing.** Google's map results and the answers AI assistants give lean on listings like these, and today every review the site shows is our partner's, from his own Google listing (`lib/partner-reviews`). Each wants a working website, so open them once the site is live, under the brand's real name, "MAPL Tours Bahamas", with nothing added to it.
   - **Google Business Profile** (business.google.com). Google lists a business that "must make in-person contact with customers during its stated hours", and not "online-only businesses" or "lead generation agents or companies" (its "Business eligibility and ownership guidelines"). With no office that guests visit, ours is a service-area business: its address hidden, and the area it serves within about two hours' drive of where it is based. That address must be a real place of business: "P.O. boxes or mailboxes located at remote locations aren't acceptable", nor is a virtual office unless it is staffed during business hours ("Guidelines for representing your business on Google"; both read Dec 22 2026). So it needs a place of our own on New Providence. Never an address we do not work from: our partner's is his own business's.
   - **Tripadvisor**, as a tour operator in Nassau, through its Management Center (tripadvisor.com/Owners). Look first for a listing a traveller has already added, and claim it rather than open a second. Its "Listings Policies and Guidelines" count a business that offers "guided or self-guided tours, classes, or transportation services" and is open "at least 12 consecutive weeks of the year". Answers on its support forum, some from its staff and some years old, say it does not list booking sites or travel agencies unless they hold a tour operator's licence from the country's government: put that to the lawyer with the licence question in section 3. The page refuses automated readers, so it was read through a search engine on Dec 22 2026: read it in a browser before applying.
   - Then put each address in `lib/region.ts`: `TRIPADVISOR_LISTING` (the footer's "Find us on" appears with it) and `GOOGLE_BUSINESS_PROFILE`. Both go into the structured data's `sameAs` and llms.txt's "Find us on" line (`brandProfiles`), so search engines and AI assistants tie them to this site. Set `REVIEW_URL` on Netlify, production only, to either listing's write-a-review link: the day after each trip the guest is asked for a review there, by an email that names the site its link is on (`lib/email/review-request`). Until it is set, nobody is asked.
   - Our partner's reviews and his 5.0 stay his: never copy them to our listings, or mark them up on the site as ours.

### The clip copies

The GitHub job that makes phone copies of guests' clips is off, and the site trusts no repository. Once the site is live and the repository exists: put its name and GitHub's two ids in `lib/clip-copies.ts` `CLIP_COPIES_JOB`, and turn the schedule on in `.github/workflows/clip-copies.yml`.

### Later, each on its own

The trip tips (read all of them first: `npx tsx scripts/trip-tips-preview.mts`), the tour suggestion, the welcome pop-up, the AI assistant's payment tool, the referral programme, and the MCP registry (a key pair, its public half in the code, then `mcp/server.json`).

The seven languages in the menu (`lib/i18n.ts`) were written for this site without a native speaker reading them: have each read before you promote the site in that language.
