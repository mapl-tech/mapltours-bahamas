# MAPL Tours Bahamas

Private airport rides and private tours in Nassau and on Paradise Island, booked and paid online. The sister site of MAPL Tours Jamaica and MAPL Tours Dominican Republic.

Next.js 14, TypeScript, Supabase, Stripe, Resend, Netlify.

```bash
npm install
cp .env.example .env.local     # placeholders are enough to run the site; they reach no account
npx next dev -p 3000
npx vitest run                 # the whole test suite, about ten seconds
npx tsc --noEmit -p .
npx next build
```

- **`CLAUDE.md`**: how the site is put together, where every price, photo and fact comes from, and the rules that hold it.
- **`GO-LIVE.md`**: what is left to do before it can take a booking, in order.
- **`docs/partners/`**: what our partner's page says, the government's taxi fares, the hotels, and our own words about each tour. The fare card and the catalogue are built from these.

| To change | Edit | Then run |
| --- | --- | --- |
| A ride fare or an area | `docs/partners/nassau-fares.json` | `scripts/build-ride-card.mts` |
| A hotel | `docs/partners/nassau-hotels.json` | `scripts/build-ride-card.mts` |
| A tour's price, photo or clip | `docs/partners/jermaine-catalogue-plan.json` | `scripts/build-tour-catalogue.mts` |
| A tour's words | `docs/partners/jermaine-catalogue-copy.json` | `scripts/build-tour-catalogue.mts` |
| The brand, the domain, an account's id | `lib/region.ts` | nothing |

A production build on Netlify refuses to run until the domain is confirmed, the partner's rates are agreed and every photo and film is licensed (`scripts/check-partner-media.mjs`). A local build only warns.
