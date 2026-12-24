/**
 * Chrome's origin trial for WebMCP (developer.chrome.com/origintrials, "WebMCP"), registered by the owner on Dec 24 2026
 * for https://mapltoursbahamas.com alone: no subdomains, no use on other sites. With it an ordinary Chrome, 149 to 166,
 * gives this site's pages `document.modelContext`, and a browser agent finds the tools components/WebMcpTools registers;
 * without it only a Chrome started with WebMCP switched on did. It runs out on May 25 2027 (00:00 UTC), when the trial
 * ends, and Chrome then ignores it: take it out, or put in a new one if Google has extended the trial
 * (tests/unit/origin-trial.spec.ts fails once it has run out). It is no secret: every visitor's browser is sent it.
 */
const WEBMCP_TRIAL_TOKEN =
  'AvoUtzjtIpmvdGL08EAoNw4JlOmTl8PrZxNHDArF+ryV+UckMSh7DFku1khxfnV6/HgbXnWavB9wfrNg0r1BgQUAAABUeyJvcmlnaW4iOiJodHRwczovL21hcGx0b3Vyc2JhaGFtYXMuY29tOjQ0MyIsImZlYXR1cmUiOiJXZWJNQ1AiLCJleHBpcnkiOjE4MTEyMDMyMDB9'

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lets a verification build run without clobbering the dev server's .next
  ...(process.env.NEXT_BUILD_DIST ? { distDir: process.env.NEXT_BUILD_DIST } : {}),
  images: {
    remotePatterns: [
      // This site's pictures are its own files (public/media); the remote hosts are YouTube's
      // thumbnails (a tour's film, if one ever has one) and Google's account pictures (sign-in).
      { protocol: 'https', hostname: 'i.ytimg.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
    ],
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60 * 60 * 24 * 30, // 30 days
    // 2560: a full-width hero on a 1440px Retina screen wants 2880 pixels. The optimiser never enlarges, so only the
    // larger originals gain from it.
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2560],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  },
  compress: true,
  poweredByHeader: false,
  reactStrictMode: true,
  redirects: async () => [
    // Social bio links. The profile shows a clean short URL; the redirect
    // carries the attribution tags, which both GA and lib/attribution read
    // off the landing URL. Temporary (307) so the tagging can evolve
    // without browsers caching a stale destination.
    { source: '/ig', destination: '/?utm_source=instagram&utm_medium=bio', permanent: false },
    { source: '/tt', destination: '/?utm_source=tiktok&utm_medium=bio', permanent: false },
    // No other redirects: this domain has no old addresses.
  ],
  headers: async () => [
    // Videos — immutable, 1 year
    {
      source: '/:path*.mp4',
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
      ],
    },
    {
      source: '/:path*.webm',
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
      ],
    },
    // Static assets — immutable, 1 year
    {
      source: '/:path*.woff2',
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
      ],
    },
    // Images in public — 30 days
    {
      source: '/images/:path*',
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400' },
      ],
    },
    // HTML pages — short cache with revalidation
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-XSS-Protection', value: '1; mode=block' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        // The WebMCP trial (WEBMCP_TRIAL_TOKEN, above). A header and not a <meta>, so the feature is on before the
        // <head> script that asks agents to wait for the tools (lib/webmcp-ready) runs.
        { key: 'Origin-Trial', value: WEBMCP_TRIAL_TOKEN },
        // Turn off browser features this site never uses, so a script that
        // does get injected cannot reach for the camera, the microphone or
        // the visitor's location. Nothing here is used by Hotjar or the tag
        // manager, and the site asks for none of it.
        //
        // `payment` is the exception, and it must name js.stripe.com. The
        // Apple Pay / Google Pay button is Stripe's Express Checkout Element,
        // an iframe served from js.stripe.com; with `payment=(self)` Chrome
        // refuses to delegate the Payment Request API to that frame
        // (document.featurePolicy.allowsFeature('payment',
        // 'https://js.stripe.com') is false), so the wallet button cannot
        // appear however the Stripe Dashboard is set. *.js.stripe.com is
        // there because Stripe says Stripe.js may start its frames on those
        // origins (the CSP list in docs.stripe.com/security/guide); a frame
        // moved there would lose the wallets the same silent way.
        {
          key: 'Permissions-Policy',
          value: [
            'camera=()', 'microphone=()', 'geolocation=()', 'payment=(self "https://js.stripe.com" "https://*.js.stripe.com")',
            'usb=()', 'magnetometer=()', 'gyroscope=()', 'accelerometer=()',
            // No 'interest-cohort' (FLoC): browsers dropped the name, and Chrome warned about it on every page (Dec 17 2026).
          ].join(', '),
        },
        // Content-Security-Policy, deliberately in REPORT-ONLY.
        //
        // This site takes card payments. An enforcing policy that is missing
        // one Stripe origin does not degrade, it stops customers paying, and
        // the payment element cannot be exercised here without creating a
        // real booking and a real PaymentIntent. So the policy ships in the
        // mode that reports violations and blocks nothing.
        //
        // TO PROMOTE IT: take one real payment end to end with devtools open,
        // confirm the console logs no CSP violation, then rename this key to
        // 'Content-Security-Policy'. Until then it is documentation that the
        // browser checks for you.
        //
        // 'unsafe-inline' and 'unsafe-eval' are present because Next.js
        // inlines hydration scripts and the tag manager evaluates its
        // container. Removing them needs per-request nonces, which is a
        // separate piece of work.
        //
        // The Stripe origins are Stripe's own list for Stripe.js and Link
        // (docs.stripe.com/security/guide, "Content Security Policy").
        // fonts.googleapis.com is in connect-src because Stripe.js fetches the
        // Elements `fonts` cssSrc with fetch(), which that directive governs.
        {
          key: 'Content-Security-Policy-Report-Only',
          value: [
            "default-src 'self'",
            "base-uri 'self'",
            "object-src 'none'",
            // No frame-ancestors: a report-only policy ignores it and Safari says so on every page. Framing is refused
            // by X-Frame-Options: DENY above.
            "form-action 'self'",
            "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://accounts.google.com https://js.stripe.com https://*.js.stripe.com https://www.googletagmanager.com https://static.hotjar.com https://script.hotjar.com https://www.google-analytics.com https://www.googleadservices.com https://googleads.g.doubleclick.net https://connect.facebook.net",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
            "font-src 'self' data: https://fonts.gstatic.com https://script.hotjar.com",
            "img-src 'self' data: blob: https:",
            // Guest clips stream from Supabase storage.
            "media-src 'self' blob: https://*.supabase.co",
            "frame-src https://accounts.google.com https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://link.com https://*.link.com https://www.youtube.com https://www.youtube-nocookie.com https://vars.hotjar.com",
            "connect-src 'self' https://accounts.google.com https://api.stripe.com https://link.com https://*.link.com https://fonts.googleapis.com https://*.supabase.co wss://*.supabase.co https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://connect.facebook.net https://www.facebook.com https://*.hotjar.com https://*.hotjar.io wss://*.hotjar.com https://api.supabase.com",
            "worker-src 'self' blob:",
            // No upgrade-insecure-requests: a report-only policy ignores it
            // and Chrome logs an error for it on every page.
            // Where violations go (app/api/csp-report logs one line each): without it the policy reported to no one,
            // and Safari logged that on every page (Dec 12 2026).
            'report-uri /api/csp-report',
          ].join('; '),
        },
      ],
    },
  ],
};

export default nextConfig;
