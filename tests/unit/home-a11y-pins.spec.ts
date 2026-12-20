import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Accessibility repairs measured on the home page at 320 to 1440 in Chrome and WebKit, pinned here because each one is
 * easy to undo by accident:
 * - words printed on a photo sit on their own dark plate, so a bright beach or sky cannot wash them out;
 * - every menu that opens closes on Escape and gives the keyboard back to the button that opened it;
 * - the notice after an add is announced (its status region is in the page before the words);
 * - touch targets stand 8px apart and focus rings are never clipped.
 */

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const css = read('app/globals.css')

describe('words on photos', () => {
  test('the plate is held at 0.62 from the card edge to the top of the text, then eases out', () => {
    // A photo painted pure white under 0.62 black is #616161, which leaves white 6.2:1 and white at 0.88
    // (--text-on-photo-2) 5.2:1, and lets the photo show through behind the words.
    expect(css).toMatch(/\.photo-text \{ position: relative; z-index: 1; \}/)
    expect(css).toMatch(/\.photo-text::before \{[^}]*top: calc\(-1 \* var\(--photo-text-fade, 56px\)\);/)
    expect(css).toMatch(/\.photo-text::before \{[^}]*background: linear-gradient\(0deg, rgba\(0,0,0,0\.62\) 0, rgba\(0,0,0,0\.62\) calc\(100% - var\(--photo-text-fade, 56px\)\),/)
    expect(css).toContain('--text-on-photo-2: rgba(255,255,255,0.88);')
    // The destination tiles draw the same plate behind their words, not a band over the tile's lower 62%.
    expect(css).toMatch(/\.dest-card__text::before \{[^}]*rgba\(0,0,0,0\.62\) 0, rgba\(0,0,0,0\.62\) calc\(100% - 64px\)/)
    expect(css).not.toContain('.dest-card__scrim')
    expect(read('components/DestinationRail.tsx')).not.toContain('dest-card__scrim')
  })

  test('a label with no plate under it has its own chip, and "New" on a photo is a badge in the deep aqua', () => {
    // On a fade over the lower half of the photo a bright picture washed the tour card's place label out; on its own 0.62
    // chip it keeps 5.7:1.
    expect(css).toMatch(/\.photo-chip \{[^}]*background: rgba\(0,0,0,0\.62\);[^}]*color: rgba\(255,255,255,0\.94\);/)
    expect(css).not.toContain('.overlay-bottom')
    const card = read('components/ExpCard.tsx')
    expect(card).toContain('<span className="photo-chip" style={{ position: \'absolute\', bottom: 12, left: 12, zIndex: 3, pointerEvents: \'none\' }}>')
    expect(card).not.toContain('overlay-bottom')
    // The light accent would fall under 4.5:1 on the plate over a white photo, so "New" is a badge: white on the brand's
    // deep aqua, 8.4:1 whatever the photo.
    expect(css).toMatch(/\.photo-badge \{[^}]*background: var\(--brand-deep\); color: #fff;/)
    const feed = read('components/FeedView.tsx')
    expect(feed.match(/<span className="photo-badge">/g)?.length).toBe(2)
    expect(read('components/MobileShort.tsx')).toContain("<span className=\"photo-badge\">{t('New')}</span>")
    const trending = feed.slice(feed.indexOf('<div className="grid-trending hide-mobile">'), feed.indexOf('{/* Remaining viral cards, smaller grid */}') + 3000)
    expect(trending).not.toContain('var(--text-on-dark-2)')
    expect(trending).not.toContain('var(--gold-warm)')
  })

  test('every card that prints its title on the photo uses the plate', () => {
    const feed = read('components/FeedView.tsx')
    expect(feed).toContain('<div className="photo-text photo-text--24" style={{ flex: 1, minWidth: 0 }}>') // featured trending card
    expect(feed).toContain('<div className="photo-text" style={{ flex: 1, minWidth: 0 }}>') // the four smaller ones
    expect(feed).toContain('<div className="photo-text photo-text--12" style={{ position: \'absolute\', left: 12, right: 12, bottom: 12, color: \'#fff\' }}>') // phone poster grid
    expect(read('components/MobileShort.tsx')).toContain('<div className="photo-text photo-text--flush" style={{')
    // The card-wide fades the plate replaced left titles at 1.5 to 3.8:1 on the real photos.
    expect(feed).not.toContain("rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.1) 50%, transparent 100%")
    expect(feed).not.toContain("rgba(0,0,0,0) 45%, rgba(0,0,0,0.78) 100%")
  })
})

describe('menus give the keyboard back', () => {
  test('Escape in the phone menu returns focus to the Menu button', () => {
    const nav = read('components/TopNav.tsx')
    expect(nav).toContain('else if (showMenu) menuBtnRef.current?.focus({ preventScroll: true })')
    expect(nav).toMatch(/<button\s+ref=\{menuBtnRef\}\s+className="hide-desktop"/)
  })

  test('Tab stays inside the open phone menu (the page behind it is covered), cycling back through the Menu button', () => {
    const nav = read('components/TopNav.tsx')
    expect(nav).toContain("const sheet = showSearch ? searchSheetRef.current : showMenu ? menuSheetRef.current : null")
    expect(nav).toContain('const f = showMenu && !showSearch && menuBtnRef.current ? [menuBtnRef.current, ...inSheet] : inSheet')
    expect(nav).toMatch(/<nav\s+ref=\{menuSheetRef\}\s+className="hide-desktop nav-sheet"/)
  })

  test('the language and currency menu says whether it is open, and closes on Escape, a tap outside or focus leaving', () => {
    const sw = read('components/LanguageSwitcher.tsx')
    expect(sw).toContain('aria-expanded={open}')
    expect(sw).toContain('aria-controls={open ? listId : undefined}')
    expect(sw).toContain("<span className=\"visually-hidden\">{t('Language and currency')}: </span>")
    // Taken in the capture phase, so inside the phone menu Escape closes only this list.
    expect(sw).toContain("window.addEventListener('keydown', onKey, true)")
    expect(sw).toContain('toggle.current?.focus({ preventScroll: true })')
    expect(sw).toContain("document.addEventListener('pointerdown', outside)")
    expect(sw).toContain("document.addEventListener('focusin', outside)")
  })
})

describe('what an add says', () => {
  test('the status region is always in the page, so the notice is read when it arrives', () => {
    // ARIA22: the container holds role=status before the message; one added with its words is often not read.
    const notice = read('components/TripNotice.tsx')
    expect(notice).toContain('<div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">')
    expect(notice).toContain('{notice ? <span key={notice.id}>{notice.text}</span> : null}')
    expect(notice).not.toContain('if (!notice) return null')
    expect(notice.match(/role="status"/g)).toHaveLength(1)
  })
})

describe('targets and rings', () => {
  test('footer rows on touch screens are 44px tall and 8px apart', () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.footer-link \{ display: flex; align-items: center; min-height: 44px; margin-bottom: 8px; \}/)
  })

  test('paragraphs on phones and tablets are 16px', () => {
    expect(css).toContain('@media (max-width: 1023px) { .body-copy { font-size: 16px !important; } }')
    const feed = read('components/FeedView.tsx')
    // The 'Two ways' step lines are among the six: they read as paragraphs, and measured 14px on phones.
    expect((feed.match(/className="(?:concierge-body )?body-copy"/g) ?? []).length).toBe(6)
    expect(read('components/Footer.tsx')).toContain('<p className="body-copy" style={{')
  })

  test('gutters clear a notch when the phone is held sideways (the page opts into viewport-fit=cover)', () => {
    expect(css).toContain('padding-left: max(16px, env(safe-area-inset-left, 0px));')
    expect(css).toContain('padding-left: max(16px, env(safe-area-inset-left, 0px)) !important;')
    for (const g of [24, 32, 48]) expect(css).toContain(`padding-left: max(${g}px, env(safe-area-inset-left, 0px)); padding-right: max(${g}px, env(safe-area-inset-right, 0px));`)
  })

  test('the story row leaves room for the 2px ring that sits 2px out', () => {
    expect(css).toContain('margin: -4px 0 -2px -6px; padding: 6px 0 6px 6px;')
    expect(css).toContain('scroll-padding-left: 6px;')
  })
})
