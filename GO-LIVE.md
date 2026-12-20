# MAPL Tours Bahamas: going live

What has to be true before this site can take a booking, in order. Nothing here is done yet (Dec 20 2026): the site is built and tested on one Mac, and reaches no account. Every account below is this site's own, never a sister site's.

Three things stop a deploy by design, whatever else is ready (`scripts/check-partner-media.mjs`): a domain nobody has confirmed, rates our partner has not agreed, and any photo or film without its owner's permission on record. Clear them by recording what is true, never by editing the check.

## 1. The domain

1. Register the domain (the code uses `mapltoursbahamas.com`, which nobody has registered or looked up), or choose another and change `SITE_HOST` in `lib/region.ts`. If it changes, also the address in `.env.example`, `scripts/encode-tour-clips.mjs`, `scripts/wise-webhook-subscribe.mjs` and the two legal pages (`grep -rn mapltoursbahamas.com`).
2. Put its DNS where the Netlify site will use it, and open the mailbox `contact@` on it.
3. Set `domain.confirmed` to true in `lib/partner-status.json`.

## 2. Ask Jermaine

He has not been written to. These are the questions his own page leaves open (`docs/partners/jermaine-site.json` `questions`):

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

Then put his answers in `docs/partners/nassau-fares.json` and `jermaine-catalogue-plan.json`, run the two build scripts, and set each card to `agreed` in `lib/partner-status.json`.

## 3. Legal, with a lawyer

- **The company.** The Terms, the Privacy Policy and the checkout's terms and waiver say "MAPL Tours Limited, a company registered in Jamaica", with Jamaica's law and courts. That is the family's text, carried over: the brand, the address, the country we drive in and the facts about prices were changed, and nothing else. They need the company that sells here and its law.
- **The Privacy Policy** names Google Analytics, Hotjar, Google Ads and Meta, none of which is on yet, and says the database is in Frankfurt, where `scripts/setup-supabase.mjs` makes it in the eastern United States. Make the policy and the accounts agree.
- **The waiver** lists activities this site does not sell (cliff diving, rafting, ATVs and more) and a company, MAPL Tech, in its release.
- **Taxi fares are set by law in The Bahamas, as a maximum** (S.I. 14 and 15 of 2024). A ride here costs a guest more than that maximum, because the price carries the booking service and the card fee. Ask whether a company may sell a pre-booked ride at that price, what licence it needs, and whether VAT applies.
- `tests/unit/legal-pricing-claims.spec.ts` counts what is left of Jamaica in these pages: change it with the words.

## 4. Permissions for photos and films

`lib/partner-media.json` has every file, its source and its licence. Anything `pending` needs its owner's permission in writing, filed with the project's records, then `granted` with who and when. A YouTube channel's permission is the channel owner's, not our partner's.

Pending (17 files, Dec 20 2026): stills and takes from other people's YouTube films, used on the owner's word ("feel free to use youtube video, we will get permissions after"). Ask each channel, through YouTube or the contact its page gives, for written permission to use the named stretch on this site and in its emails:

- **Natalie Travel and Music**, film x_TUfqf-9ww: tour 201's clip, the Queen's Staircase and its waterfall (four files in `natalie-travel-and-music/shorts`). Two visitors far off at the top of the steps were painted out.
- **Adventures For Two**, film 45DbC0zSuHM: the flamingos marching at Ardastra Gardens, tour 202's clip, its card photo and circle, and two email cuts (eight files).
- **TampaAerialMedia**, film iICK9W44aCg: Goodman's Bay on Cable Beach (the Cable Beach area tile, and an email cut), Baha Mar's beach and pier (the Baha Mar guide) and the Fish Fry at Arawak Cay (its guide). A hotel's name was painted out; a bar's name, a phone number and a stallholder's face were softened.
- **Ocean shells**, film 0dV16xBz6mQ: the waterfall by the Queen's Staircase, on the guide to Nassau's sights.

If a channel says no, replace its files under new names (never under the same name: `/media` is cached for a year) and take its records out of `lib/partner-media.json`. Jermaine's own channel (JermainesTaxiAndTours) has "Above BahaMar" (yP9ERqpfCeg) and "Cable Beach Nassau Bahamas from Above and Below" (WIDdHfaJN4Y), not yet watched: his films would need only his word.

Granted already: the Wikimedia Commons photos, each under its own licence and named on `/credits` (a CC BY licence asks for the maker, the licence and our changes, so keep that page and its footer link). Two of them, the Lyford Cay and the Clifton aerials (the Lyford Cay and South Ocean area tiles), say on Commons that they are stills of the YouTube film 60HSJf6jggU under YouTube's Creative Commons licence, and no Commons reviewer has confirmed it: read the film's licence line, and replace the two tiles if it is not CC BY.

Ask Jermaine too for his own photos and a phone clip of him driving, his vehicle and his guests (who agree to be shown): his own would replace other people's.

## 5. The accounts

1. **Supabase:** a new account of this site's own. Put its access token in `.env.local` as `SUPABASE_ACCESS_TOKEN` and run `node scripts/setup-supabase.mjs`: it makes the project, the tables and the sign-in settings, writes the keys to `.env.local` without printing them, and checks everything the code uses. It refuses an account that holds a sister's project, and a domain not confirmed in step 1. Afterwards, by hand: the two database webhooks (`reward_unlocked` after insert on `user_rewards` to `/api/hooks/reward-unlocked`; `video_status` after insert or update on `user_tour_videos` to `/api/hooks/video-status`; header `x-supabase-secret` with `SUPABASE_WEBHOOK_SECRET`), your own row in `public.admins` after signing in once, and the welcome code (`BAHAMAS5`, 5%) if you want it.
2. **Resend:** verify the domain, a key for the site, and a second that can only send for Supabase's sign-in emails (`SUPABASE_SMTP_RESEND_KEY`; then run the setup script again).
3. **Stripe:** this site's own account, or the one the sisters share. Either way its own webhook endpoint (`/api/webhooks/stripe`: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.refunded`) and its own signing secret, and the domain registered for Apple Pay. In a shared account each site ignores the others' payments (its gift cards are `bs_gift_card`).
4. **GitHub and Netlify:** a repository and a site. Builds need a Stripe key to run at all. Set the variables in `.env.example`, production only for the secrets and our partner's inboxes. If the repository is public, so are the photos, these notes and `docs/partners`.
5. **Google:** a Places key (the villa search), a sign-in client (`GOOGLE_SIGN_IN_CLIENT_ID` in `lib/region.ts`, and in Supabase), Search Console. Until the client exists the Google buttons are not drawn.
6. **Analytics**, each in `lib/region.ts` `ANALYTICS`: Tag Manager or GA4, a Meta pixel, Hotjar.
7. **Social accounts and listings** in `lib/region.ts`. The handle the clips show is `@mapltoursbahamas` (`SOCIAL_HANDLE`): register it, or change it.

## 6. Paying the partner

The prices take paying him as free. If it costs something (a bank transfer, a conversion), add it to `TRANSFER_MARGIN` and `TOUR_MARGIN` before launch. The payout job pays only a Wise account held by him: leave `WISE_PAYOUTS_ENABLED` unset until that is settled, and tick payments by hand in the admin.

The referral pages promise partners and referrers their share "into your own Wise account" in US dollars. Find out whether a business or a person in The Bahamas can hold one before the programme opens; if not, change those pages first.

## 7. The first deploy, then the money

1. `npx tsc --noEmit -p .`, `npx vitest run`, and a build, all clean. Walk the site at 390 and 1440.
2. Deploy. Read `/`, `/transfers`, a hotel page, a tour, `/robots.txt`, `/sitemap.xml` and `/llms.txt` on the live domain.
3. One real ride and one real tour on your own card, then both refunded in the admin. Watch the webhook, the guest's emails, his alert, and the booking in the driver portal.
4. The scheduled jobs one at a time, each after a dry run (`?dry=1`).
5. **Name a driver on every paid ride** (the dispatch page, or the driver portal once Jermaine can sign in). No ride carries one by itself. A ride nobody is named for still gets its day-of email, six hours ahead, saying we are confirming who drives. When you know who drives every ride, set `DEFAULT_DRIVER` in `lib/dispatch.ts` and the question goes away.
6. Tell the search engines: `npx tsx scripts/indexnow-submit.mts`, and submit the sitemap in Search Console and Bing.

### The clip copies

The GitHub job that makes phone copies of guests' clips is off, and the site trusts no repository. Once the site is live and the repository exists: put its name and GitHub's two ids in `lib/clip-copies.ts` `CLIP_COPIES_JOB`, and turn the schedule on in `.github/workflows/clip-copies.yml`.

### Later, each on its own

The trip tips (read all of them first: `npx tsx scripts/trip-tips-preview.mts`), the tour suggestion, the welcome pop-up, the AI assistant's payment tool, the referral programme, and the MCP registry (a key pair, its public half in the code, then `mcp/server.json`).

The seven languages in the menu (`lib/i18n.ts`) were written for this site without a native speaker reading them: have each read before you promote the site in that language.
