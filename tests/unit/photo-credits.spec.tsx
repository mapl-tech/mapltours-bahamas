import { describe, test, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import fs from 'node:fs'
import path from 'node:path'
import media from '../../lib/partner-media.json'
import { PHOTO_CREDITS } from '../../lib/photo-credits'
import CreditsPage, { metadata } from '../../app/credits/page'
import sitemap from '../../app/sitemap'

/**
 * The photo credits page. Some of the site's photographs are free to use on the condition that their maker is named,
 * the licence linked and the change said (Creative Commons Attribution). A photo published without that is a licence
 * broken, so the page is read from the media record and held to it here.
 */
interface Rec { file: string; licenceNote?: string; source?: string; shows?: string; credit?: { title: string; author: string; licence: string; licenceUrl: string | null; source: string; changes: string } }
const files = (media as { files: Rec[] }).files
const html = renderToStaticMarkup(<CreditsPage />)
const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')

describe('photo credits', () => {
  test('every file whose licence asks for a name has one on record, with its source, its licence and what we changed', () => {
    const asks = files.filter((f) => /CC[ -]BY|Creative Commons Attribution/i.test(f.licenceNote ?? ''))
    expect(asks.length).toBeGreaterThan(0)
    // An email's cut of a photo is credited as the photo it was cut from: one photograph, one line on the page.
    const photoOf = (f: Rec) => (f.file.startsWith('/media/partners/email/') ? files.find((x) => x.file === f.source)! : f)
    for (const f of asks) expect(photoOf(f).credit, f.file).toBeTruthy()
    for (const f of files.filter((x) => x.file.startsWith('/media/partners/email/'))) expect(f.credit, f.file).toBeUndefined()
    for (const f of files.filter((x) => x.credit)) {
      const c = f.credit!
      expect(c.author.trim(), f.file).not.toBe('')
      expect(c.title.trim(), f.file).not.toBe('')
      expect(c.source, f.file).toMatch(/^https:\/\//)
      expect(c.changes, f.file).toMatch(/^[A-Z].*[^.]$/)
      // A share-alike licence would bind our own page: none may be used.
      expect(c.licence, f.file).not.toMatch(/-?SA\b|NC\b|ND\b/)
      if (/^CC BY/.test(c.licence)) expect(c.licenceUrl, f.file).toMatch(/^https:\/\/creativecommons\.org\/licenses\/by\//)
      expect((f.shows ?? '').trim(), `${f.file} says what it shows`).not.toBe('')
    }
  })

  test('the page names each maker, links the photo and the licence, and says what we changed', () => {
    expect(PHOTO_CREDITS).toHaveLength(files.filter((f) => f.credit).length)
    for (const c of PHOTO_CREDITS) {
      expect(html, c.file).toContain(`href="${esc(c.source)}"`)
      expect(html, c.file).toContain(esc(c.author))
      expect(html, c.file).toContain(esc(c.licence))
      if (c.licenceUrl) expect(html, c.file).toContain(`href="${esc(c.licenceUrl)}"`)
      expect(html, c.file).toContain(`${esc(c.changes)}.`)
    }
  })

  test('our own words on the page are in American spelling: what each photo shows and what we changed', () => {
    // A maker's title is theirs, kept as written, and a place keeps its own name ("Nassau Harbour", "Harbour Island").
    const proper = /Nassau Harbour|Harbour Island|Harbour Lighthouse|Governor's Harbour|Harbour Bay/g
    const BRITISH = /\b(harbour|colour|centre|metres?|neighbour|favourite|flavour|grey|travell(ed|ing))\b/i
    for (const c of PHOTO_CREDITS) {
      expect(c.shows.replace(proper, ''), c.file).not.toMatch(BRITISH)
      expect(c.changes, c.file).not.toMatch(BRITISH)
    }
  })

  test('it is linked from every page\'s footer, kept out of search results and off the sitemap', () => {
    expect(read('components/Footer.tsx')).toContain("{ label: 'Photo credits', href: '/credits' }")
    expect(metadata.robots).toMatchObject({ index: false, follow: true })
    expect(sitemap().map((p) => p.url).filter((u) => u.includes('/credits'))).toEqual([])
  })
})
