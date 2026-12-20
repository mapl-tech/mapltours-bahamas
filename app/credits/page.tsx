import Image from 'next/image'
import EditorialPage, { Section } from '@/components/EditorialPage'
import { pageMetadata } from '@/lib/page-metadata'
import { PHOTO_CREDITS, USES_PIXABAY } from '@/lib/photo-credits'
import { BRAND, CONTACT_EMAIL } from '@/lib/region'

/**
 * Who took the photographs. Some of them are free to use on the condition that their maker is named, the licence
 * linked and any change said (Creative Commons Attribution); this page does all three for each one, from the media
 * record (lib/photo-credits). Linked from the footer of every page. Out of search results: nobody looks for it there.
 */
export const metadata = pageMetadata({
  title: 'Photo Credits',
  description: `The photographers whose pictures of Nassau and Paradise Island appear on ${BRAND}, with each photo's source and license.`,
  path: '/credits',
  noindex: true,
})

const link: React.CSSProperties = { color: 'var(--accent-text)', textDecoration: 'underline', textUnderlineOffset: 3 }

export default function CreditsPage() {
  return (
    <EditorialPage slug="credits" label="Thank you" title="Photo credits">
      <Section title="The photographers">
        <p>
          Some of the photographs on this site were shared freely by the people who took them. Here is each one, with its
          maker, where it was published, its license and what we changed. Every one of them was taken in The Bahamas.
        </p>
        {PHOTO_CREDITS.length > 0 && (
          <ul className="credits">
            {PHOTO_CREDITS.map((c) => (
              <li key={c.file} className="credits__row">
                <Image src={c.file} alt="" width={120} height={90} sizes="120px" className="credits__photo" />
                <div>
                  <h3 className="credits__shows">{c.shows}</h3>
                  <p>
                    <a href={c.source} target="_blank" rel="noopener noreferrer" style={link}>{c.title}</a>
                    {' by '}
                    {c.authorUrl ? <a href={c.authorUrl} target="_blank" rel="noopener noreferrer" style={link}>{c.author}</a> : c.author}
                    {', '}
                    {c.licenceUrl ? <a href={c.licenceUrl} target="_blank" rel="license noopener noreferrer" style={link}>{c.licence}</a> : c.licence}
                    {`. ${c.changes}.`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {USES_PIXABAY && (
        <Section title="Films and other photographs">
          <p>
            The film on our home page and some of our other pictures come from the photographers and filmmakers of{' '}
            <a href="https://pixabay.com/" target="_blank" rel="noopener noreferrer" style={link}>Pixabay</a>, who let
            anyone use their work. Thank you.
          </p>
        </Section>
      )}

      <Section title="Is one of these yours?">
        <p>
          If you took a photograph or film on this site and something here is wrong, or you would like it taken down,
          write to <a href={`mailto:${CONTACT_EMAIL}`} style={link}>{CONTACT_EMAIL}</a> and we will put it right.
        </p>
      </Section>
    </EditorialPage>
  )
}
