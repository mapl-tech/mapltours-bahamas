import { pageMetadata } from '@/lib/page-metadata'
import Image from 'next/image'
import { singleExperiences, packageExperiences } from '@/lib/experiences'
import { SITE_IMAGES, SITE_IMAGE_ALT, SITE_IMAGE_POSITION } from '@/lib/images'
import { DESTINATIONS, INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, ZONES, isHotelRow } from '@/lib/airport-transfers'
import { ADMIN_CHARGE_PERCENT, CANCELLATION_WINDOW_HOURS } from '@/lib/refund-pricing'
import { BRAND, COUNTRY } from '@/lib/region'
import { toursPickupPhrase } from '@/lib/tour-facts'
import { HOTEL_ONLY_SENTENCE } from '@/lib/help-faqs'
import Footer from '@/components/Footer'

/** The tours a guest can book today (a paused tour keeps its page but is not on sale). */
const TOURS_ON_SALE = singleExperiences.length + packageExperiences.length
/**
 * Where the tours pick up, from their own pickup lines (lib/tour-facts): "pickup at your hotel or villa, and for three of
 * them at Nassau airport or the Nassau Cruise Port too". Every tour starts at a hotel or villa; the ride to the dolphins
 * never at the airport or the port, so no sentence here says "your ship" of every tour.
 */
const TOURS_PICKUP = toursPickupPhrase()
/** The parts of the island the rides serve, and the hotels on the fare card: counted, never typed. */
const AREAS_SERVED = new Set(Object.values(ZONES).map((z) => z.area)).size
const HOTELS = new Set(DESTINATIONS.filter(isHotelRow).map((d) => d.hotelId)).size

export const metadata = pageMetadata({
  title: 'About Us: Private Rides and Tours in Nassau',
  description: `${BRAND} sells private rides from Nassau airport and ${TOURS_ON_SALE} private tours of New Providence and Paradise Island, run by a licensed local operator.`,
  path: '/about',
})

const VALUES = [
  {
    title: 'The whole island, not one resort',
    body: "History, food, beaches and wildlife in one small place: the Queen's Staircase and Fort Charlotte, conch at the Fish Fry, the marching flamingos, the pink buildings of Parliament Square, the sand at Cable Beach and Love Beach. Take a tour that covers them, or a driver for half a day and choose for yourself.",
  },
  {
    title: 'Picked up and brought back',
    body: `Choose a tour, pick the day and how many of you are going, and your driver picks you up in Nassau, on Cable Beach or on Paradise Island and brings you back. Our tours come with ${TOURS_PICKUP}.${HOTEL_ONLY_SENTENCE ? ` ${HOTEL_ONLY_SENTENCE}` : ''} Coming in on a cruise? The day is planned around your all-aboard time.`,
  },
  {
    title: 'No car to rent',
    body: `${COUNTRY} drives on the left, and parking in old Nassau takes patience. Every tour comes with the ride, just your group and your driver, and every airport ride is private, door to door. There is no rental car to arrange and no route to work out.`,
  },
  {
    title: 'Honest about what you pay',
    body: `The price you see is the price you pay us, and nothing is added at checkout. An airport ride has one fare for ${INCLUDED_WORDS} and adds a little for each extra guest, up to ${MAX_TRANSFER_PASSENGERS}; a tour has one price for your group, and a bigger party adds a set amount for each extra guest. Entry fees and lunch are yours to choose and pay on the day. You book and pay online, and you do not need an account. Cancellations are flexible within ${CANCELLATION_WINDOW_HOURS} hours of booking, less a ${ADMIN_CHARGE_PERCENT} administration charge.`,
  },
]

// Counted from the catalogue and the fare card at build time, so the page
// can never claim a number the site does not sell.
const STATS = [
  { value: String(TOURS_ON_SALE), label: 'Private tours' },
  { value: String(HOTELS), label: 'Hotels we drive to' },
  { value: String(AREAS_SERVED), label: 'Parts of the island' },
]

/** Where the story's photo was taken, on its label. */
const ABOUT_STORY_PLACE = 'West Hill Street, Nassau'
const GOLD = 'var(--gold)' // the logo's gold bar, as a hairline
/** AA-compliant gold for text on a light surface, mirrors --gold-text. */
const GOLD_TEXT = 'var(--gold-text)'
const GOLD_WARM = 'var(--gold-warm)'
const INK = '#171614'

export default function AboutPage() {
  return (
    <div style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)', background: 'var(--bg)', color: INK }}>
      {/* ═══════════════════════════════════
         HERO, cinematic full-bleed
         ═══════════════════════════════════ */}
      <section style={{
        position: 'relative',
        height: 'min(78vh, 760px)',
        minHeight: 520,
        width: '100%',
        overflow: 'hidden',
        background: INK,
      }}>
        <Image
          src={SITE_IMAGES.about}
          alt={SITE_IMAGE_ALT.about}
          // On a phone the frame is taller than it is wide, so the 4:3 photo is drawn at well over twice the screen's width.
          fill priority sizes="(max-width: 767px) 225vw, 100vw"
          style={{ objectFit: 'cover', objectPosition: SITE_IMAGE_POSITION.about }}
        />
        {/* Ink wash, readable without washing out the image: the middle is the darkest, where the heading
            wraps on a phone. */}
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(180deg, rgba(23,22,20,0.55) 0%, rgba(23,22,20,0.35) 30%, rgba(23,22,20,0.55) 55%, rgba(23,22,20,0.88) 100%)',
        }} />
        {/* Fine hairline at top, editorial chrome */}
        <div style={{
          position: 'absolute', top: 28,
          left: '6vw', right: '6vw',
          height: 1, background: 'rgba(255,255,255,0.22)',
        }} />

        {/* Kicker + masthead marque */}
        <div style={{
          position: 'absolute',
          top: 48,
          left: '6vw', right: '6vw',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          color: 'rgba(255,255,255,0.86)',
        }}>
          {/* Small labels over a bright photo: each on its own ink chip, so they
              read at 4.5:1 or better whatever lies under them. */}
          <span className="photo-eyebrow">Our Story</span>
          <span className="photo-eyebrow photo-eyebrow--quiet">{COUNTRY}</span>
        </div>

        {/* Title block, anchored bottom-left, editorial hang */}
        <div style={{
          position: 'absolute',
          bottom: 'clamp(40px, 7vh, 88px)',
          left: '6vw', right: '6vw',
          maxWidth: 1040,
        }}>
          <h1 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontSize: 'clamp(2.75rem, 8.2vw, 6.75rem)',
            lineHeight: 0.96,
            letterSpacing: '-0.035em',
            color: '#fff',
            textWrap: 'balance',
          }}>
            Explore {COUNTRY},<br />
            <span style={{ fontStyle: 'italic', fontWeight: 700, color: '#fff' }}>your way</span>.
          </h1>
          <p style={{
            marginTop: 'clamp(18px, 2.5vh, 28px)',
            maxWidth: 580,
            fontFamily: 'var(--font-dm-sans)',
            fontSize: 'clamp(14.5px, 1.6vw, 17px)',
            lineHeight: 1.55,
            color: 'rgba(255,255,255,0.82)',
            fontWeight: 400,
          }}>
            For visitors who would rather see the island than the inside of a resort, and would rather not drive on the left to do it.
          </p>
        </div>
      </section>

      {/* ═══════════════════════════════════
         MANIFESTO, oversized pull quote
         ═══════════════════════════════════ */}
      <section style={{
        maxWidth: 1100, margin: '0 auto',
        padding: 'clamp(72px, 10vh, 140px) 6vw clamp(48px, 6vh, 80px)',
      }}>
        <p style={{
          fontFamily: 'var(--font-dm-sans)', fontSize: 12,
          fontWeight: 600, textTransform: 'uppercase',
          letterSpacing: '0.24em', color: 'var(--gold-text)',
          marginBottom: 28,
        }}>
          <span style={{ display: 'inline-block', width: 32, height: 1, background: GOLD, verticalAlign: 'middle', marginRight: 14 }} />
          Manifesto
        </p>
        <p style={{
          fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
          fontSize: 'clamp(1.75rem, 3.8vw, 3.1rem)',
          lineHeight: 1.12,
          letterSpacing: '-0.022em',
          color: INK,
          textWrap: 'balance',
          maxWidth: 940,
        }}>
          Pick the day you want, and
          {' '}
          <span style={{ fontStyle: 'italic', color: GOLD_TEXT }}>you are picked up at your hotel or villa and brought back</span>.
          {' '}
          Airport rides too, timed to your flight.
        </p>
      </section>

      {/* ═══════════════════════════════════
         TWO-COLUMN: IMAGE + LONG-FORM
         ═══════════════════════════════════ */}
      <section style={{
        maxWidth: 1260, margin: '0 auto',
        padding: '0 6vw clamp(72px, 10vh, 140px)',
      }}>
        <div className="about-split">
          {/* A figure, and the place its caption: alone in the page's text, "West Hill Street, Nassau" read as our
              address. "Photo:" is for whoever reads the words without the picture; the label on the photo says enough. */}
          <figure className="about-split-img">
            <Image
              src={SITE_IMAGES.aboutStory}
              alt={SITE_IMAGE_ALT.aboutStory}
              fill sizes="(max-width: 768px) 100vw, 45vw"
              style={{ objectFit: 'cover' }}
            />
            <figcaption style={{
              position: 'absolute', left: 20, bottom: 20,
              padding: '7px 12px', borderRadius: 9999,
              background: 'rgba(23,22,20,0.72)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              color: 'rgba(255,255,255,0.92)',
              fontFamily: 'var(--font-dm-sans)', fontSize: 12,
              fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase',
            }}>
              <span className="visually-hidden">Photo: </span>{ABOUT_STORY_PLACE}
            </figcaption>
          </figure>

          <div className="about-split-copy">
            <p style={{
              fontFamily: 'var(--font-dm-sans)', fontSize: 12,
              fontWeight: 600, textTransform: 'uppercase',
              letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 18,
            }}>
              What we do
            </p>
            <h2 style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
              fontSize: 'clamp(1.5rem, 2.6vw, 2.25rem)',
              lineHeight: 1.12, letterSpacing: '-0.018em',
              color: INK, marginBottom: 24, textWrap: 'balance',
            }}>
              One island, and far more on it than the pool.
            </h2>
            <p style={{ fontSize: 16, lineHeight: 1.8, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', marginBottom: 20 }}>
              Most visitors to Nassau see the airport road, their resort and a few shops on Bay Street. The rest is minutes away: a staircase cut by hand through solid limestone, a fort above the harbor, flamingos that march for their visitors at Ardastra Gardens, the painted stalls of the Fish Fry on Arawak Cay, and the quieter beaches out west.
            </p>
            <p style={{ fontSize: 16, lineHeight: 1.8, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', marginBottom: 20 }}>
              {BRAND} is how you reach it. Choose from {TOURS_ON_SALE} tours, each private for your group with your own driver and run by a licensed local operator in Nassau, with {TOURS_PICKUP}. You see the full price for your party before you pay.
            </p>
            <p style={{ fontSize: 16, lineHeight: 1.8, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)' }}>
              We also sell private rides from Nassau airport to hotels, villas and the cruise port, at one fixed fare for {INCLUDED_WORDS} and a little more for each extra guest. The same local partner runs them. Your flight is tracked, your driver waits at arrivals with your name, and their name, vehicle and plate reach you by email before pickup, whether or not you book anything else.
            </p>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════
         VALUES, numbered editorial list (no cards)
         ═══════════════════════════════════ */}
      <section style={{ background: '#FAF9F7' }}>
        <div style={{
          maxWidth: 1260, margin: '0 auto',
          padding: 'clamp(72px, 10vh, 140px) 6vw',
        }}>
          <div style={{
            display: 'flex', alignItems: 'baseline',
            justifyContent: 'space-between', flexWrap: 'wrap',
            gap: 24, marginBottom: 56,
          }}>
            <div>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 12,
                fontWeight: 600, textTransform: 'uppercase',
                letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 14,
              }}>
                How it works
              </p>
              <h2 style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                fontSize: 'var(--fs-h2)',
                lineHeight: 1.08, letterSpacing: '-0.02em',
                color: INK, textWrap: 'balance', maxWidth: 720,
              }}>
                The whole island within reach, at a price you can see.
              </h2>
            </div>
            <p style={{
              fontFamily: 'var(--font-dm-sans)', fontSize: 12,
              fontWeight: 500, letterSpacing: '0.22em', textTransform: 'uppercase',
              color: 'var(--text-tertiary)',
            }}>
              Four things
            </p>
          </div>

          <ol style={{ listStyle: 'none', padding: 0, margin: 0, borderTop: '1px solid rgba(23,22,20,0.12)' }}>
            {VALUES.map((v, i) => (
              <li key={v.title} style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(56px, 92px) 1fr',
                gap: 'clamp(16px, 3vw, 48px)',
                padding: 'clamp(28px, 4.5vh, 48px) 0',
                borderBottom: '1px solid rgba(23,22,20,0.12)',
                alignItems: 'baseline',
              }}>
                <span style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                  fontSize: 'clamp(1.1rem, 1.5vw, 1.35rem)',
                  letterSpacing: '0.08em',
                  color: GOLD_TEXT,
                }}>
                  {toRoman(i + 1)}.
                </span>
                <div style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr', maxWidth: 880 }}>
                  <h3 style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                    fontSize: 'clamp(1.2rem, 2vw, 1.6rem)',
                    lineHeight: 1.2, letterSpacing: '-0.014em',
                    color: INK, textWrap: 'balance',
                  }}>
                    {v.title}
                  </h3>
                  <p style={{
                    fontFamily: 'var(--font-dm-sans)',
                    fontSize: 'clamp(14.5px, 1.2vw, 16px)',
                    lineHeight: 1.7,
                    color: 'var(--text-secondary)',
                  }}>
                    {v.body}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ═══════════════════════════════════
         BY THE NUMBERS, hairline-ruled row
         ═══════════════════════════════════ */}
      <section style={{
        maxWidth: 1260, margin: '0 auto',
        padding: 'clamp(72px, 10vh, 140px) 6vw',
      }}>
        <p style={{
          fontFamily: 'var(--font-dm-sans)', fontSize: 12,
          fontWeight: 600, textTransform: 'uppercase',
          letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 14,
          textAlign: 'center',
        }}>
          By the Numbers
        </p>
        <h2 style={{
          fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
          fontSize: 'clamp(1.5rem, 2.4vw, 2rem)',
          lineHeight: 1.12, letterSpacing: '-0.015em',
          color: INK, marginBottom: 'clamp(40px, 6vh, 72px)',
          textAlign: 'center', textWrap: 'balance',
        }}>
          Counted from what you can book.
        </h2>
        <div className="about-stats">
          {STATS.map((s) => (
            <div key={s.label} style={{
              flex: 1, padding: 'clamp(24px, 4vh, 40px) 8px',
              textAlign: 'center', position: 'relative',
            }}>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                fontSize: 'clamp(3rem, 7vw, 5.5rem)',
                lineHeight: 1,
                letterSpacing: '-0.04em',
                color: INK, marginBottom: 14,
              }}>
                {s.value}
              </p>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 12,
                fontWeight: 500, textTransform: 'uppercase',
                letterSpacing: '0.22em', color: 'var(--text-tertiary)',
              }}>
                {s.label}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ═══════════════════════════════════
         SIGNED CLOSING, dark band
         ═══════════════════════════════════ */}
      <section style={{
        // The ground every dark section stands on, so it meets the footer without a seam.
        background: 'var(--bg-dark)', color: '#fff',
        padding: 'clamp(80px, 12vh, 160px) 6vw',
      }}>
        <div style={{ maxWidth: 880, margin: '0 auto', textAlign: 'center' }}>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 12,
            fontWeight: 600, textTransform: 'uppercase',
            letterSpacing: '0.28em', color: GOLD_WARM, marginBottom: 28,
          }}>
            <span style={{ display: 'inline-block', width: 24, height: 1, background: GOLD_WARM, verticalAlign: 'middle', marginRight: 12 }} />
            A Letter
            <span style={{ display: 'inline-block', width: 24, height: 1, background: GOLD_WARM, verticalAlign: 'middle', marginLeft: 12 }} />
          </p>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontStyle: 'italic',
            fontSize: 'clamp(1.4rem, 2.6vw, 2rem)',
            lineHeight: 1.32,
            letterSpacing: '-0.01em',
            color: '#fff',
            textWrap: 'balance',
            marginBottom: 32,
          }}>
            &ldquo;Come for the beach. Stay for the staircase carved out of the rock, the flamingos on parade and a plate of conch by the water. That is the Nassau worth the flight.&rdquo;
          </p>
          <div style={{
            display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 6,
          }}>
            <span style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700, fontSize: 15,
              color: '#fff', letterSpacing: '-0.005em',
            }}>
              The {BRAND} Team
            </span>
            <span style={{
              fontFamily: 'var(--font-dm-sans)', fontSize: 12,
              fontWeight: 500, textTransform: 'uppercase',
              letterSpacing: '0.24em', color: 'rgba(255,255,255,0.55)',
            }}>
              Sister of MAPL Tours Jamaica
</span>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  )
}

function toRoman(n: number): string {
  const table: Array<[number, string]> = [
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ]
  let out = ''
  for (const [v, s] of table) {
    while (n >= v) { out += s; n -= v }
  }
  return out
}
