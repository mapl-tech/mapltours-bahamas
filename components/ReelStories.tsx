'use client'

import Image from 'next/image'
import Link from 'next/link'
import { singleExperiences, slugify, zoneSells, type Experience } from '@/lib/experiences'
import { useStayZone } from '@/lib/use-stay-zone'
import { useSeenReels } from '@/lib/seen-reels'
import { useHydrated } from '@/lib/use-hydrated'
import { useI18n } from '@/lib/i18n'

/**
 * A tour's name under its circle, in the two short lines a 78px column holds: the title without the city it starts with
 * ("Nassau Tour with Flamingos & Fish Fry" is "Flamingos & Fish Fry"), without its length ("Private Driver for Half
 * a Day" is "Private Driver"), and a ride by what it goes to ("Ride to the Dolphins and Back" is
 * "Dolphins"). The reel names the place and the hours.
 */
export function storyLabel(title: string): string {
  return title.replace(/^Nassau (?:Tour with )?/, '').replace(/ for (?:Half a Day|a Day)$/, '').replace(/^Ride to the (\w+)\b.*$/, '$1')
}

/**
 * The tour videos, one tap from the first screen. Before this the home page's
 * first screen showed no video at all and the Trending rail sat three screens
 * down. Each circle opens that tour's reel; a ring dims once its video has
 * been watched on this device (lib/seen-reels), so a returning visitor sees
 * what is new to them.
 */
export default function ReelStories({ lead }: { lead: Experience[] }) {
  const { t } = useI18n()
  const hydrated = useHydrated()
  const seen = useSeenReels((s) => s.seen)
  const zone = useStayZone()
  // One circle per experience: a tour sold once per pickup region ("... from <region>") would show one circle per
  // region, and circles of one name tell a guest nothing. The guest's own region's comes first when known.
  const all = [...lead, ...singleExperiences.filter((e) => !lead.some((l) => l.id === e.id))]
  const mine = zone ? [...all.filter((e) => zoneSells(e.pricing, zone)), ...all.filter((e) => !zoneSells(e.pricing, zone))] : all
  const order = mine.filter((e, i) => mine.findIndex((x) => storyLabel(x.title) === storyLabel(e.title)) === i)

  return (
    <section className="reel-stories" aria-labelledby="reel-stories-title">
      <div className="container">
        <h2 id="reel-stories-title" className="reel-stories-title">{t('Watch the tours')}</h2>
        <ul className="reel-stories-row no-scrollbar">
          {order.map((exp, i) => {
            const watched = hydrated && seen.includes(exp.id)
            return (
              <li key={exp.id}>
                <Link
                  href={`/experience/${slugify(exp.title)}`}
                  className="reel-story"
                  // "watch the video" only where there is one (its own clip
                  // or its YouTube film): a reel with neither shows the
                  // tour's photo (lib/experiences reelMedia).
                  aria-label={`${t(exp.title)}: ${exp.video || exp.youtubeId ? 'watch the video' : 'see the tour'}${watched ? ' again' : ''}`}
                >
                  <span className={watched ? 'reel-story-ring reel-story-ring--seen' : 'reel-story-ring'}>
                    {/* A moment from the tour's own video, one of its photos chosen to read in a
                        66px circle (lib/experiences storyImage): not the card's photo, which the
                        grid below shows (owner, Dec 10 2026: no picture twice), and not a stock
                        clip's first frame, which opens on water or sky (owner, Oct 4). */}
                    <Image
                      src={exp.storyImage ?? exp.image}
                      alt=""
                      width={66}
                      height={66}
                      sizes="66px"
                      quality={70}
                      loading={i < 6 ? 'eager' : 'lazy'}
                      style={{ objectPosition: exp.storyImage ? exp.storyImagePosition : exp.imagePosition }}
                    />
                  </span>
                  <span className="reel-story-label">{t(storyLabel(exp.title))}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
