import { describe, test, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'

// The site footer and the photos have nothing to do with what the page promises.
vi.mock('@/components/Footer', () => ({ default: () => null }))
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => <img alt={alt} /> }))

import PartnerPage, { metadata } from '../../app/partner/page'
import { CANCELLATION_WINDOW_HOURS } from '../../lib/refund-pricing'
import { DEFAULT_COMMISSION_PERCENT, MAX_LIVE_CODES, REFERRAL_DISCOUNT_PERCENT, percentText } from '../../lib/referrals/rules'
import { referralTerms } from '../../lib/referrals/terms'
import { typedText } from '../../lib/contact-spam'

/**
 * /partner describes the referral program (owner, Nov 29 2026: "Add the
 * referrals program to the partnership page"). A public page's number is a
 * promise, so every figure it prints must be the one the program pays: the
 * rules' own constants, and the payout day the approved terms state.
 */

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&rsquo;|’/g, "'")
    .replace(/&nbsp;| /g, ' ')
    .replace(/\s+/g, ' ')

const html = renderToStaticMarkup(<PartnerPage />)
const page = plain(html)
const section = html.match(/<section id="referrals"[\s\S]*?<\/section>/)?.[0] ?? ''
const said = plain(section)

const rate = percentText(DEFAULT_COMMISSION_PERCENT)
const discount = percentText(REFERRAL_DISCOUNT_PERCENT)
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

describe('the referral section prints what the program pays', () => {
  test('the section exists and is named by its heading', () => {
    expect(section).toContain('aria-labelledby="referrals-title"')
    expect(said).toContain(`Your guests get ${discount} off. You earn ${rate}.`)
  })

  test('the discount and the commission are the rules’ own', () => {
    expect(said).toContain(`${discount} off for your guests, on our airport rides and tours`)
    expect(said).toContain(`${rate} of what they pay comes to you, on every booking made with your codes`)
  })

  test('the payout day is the one the approved terms state', () => {
    const paid = referralTerms(DEFAULT_COMMISSION_PERCENT).find((s) => s.title === 'When you are paid')!.body
    const day = paid.match(/on the (\d+(?:st|nd|rd|th))/)?.[1]
    expect(day).toBeTruthy()
    expect(said).toContain(`The ${day} of each month, we pay you in US dollars into your own Wise account.`)
  })

  test('the payout line names Wise and nothing about where people live (owner, Dec 3 2026: the Jamaica sentence removed)', () => {
    expect(said).toContain('we pay you in US dollars into your own Wise account.')
    expect(said).not.toMatch(/Wise does not offer|live in Jamaica/i)
  })

  test('when a booking counts, as the terms say', () => {
    expect(said).toContain(`once the trip has happened and the ${CANCELLATION_WINDOW_HOURS}-hour cancellation window has closed`)
    expect(said).toContain('Cancelled or refunded bookings earn nothing.')
  })

  test('the number of codes is the rules’ own', () => {
    expect(said).toContain(`Make up to ${WORDS[MAX_LIVE_CODES]} codes, one for each place you share them.`)
  })

  test('the disclosure the terms ask of a post is named', () => {
    expect(said).toContain('In a post, say that you earn a commission.')
  })

  test('no figure is typed into the view: it only prints what the server passes', () => {
    const source = readFileSync(new URL('../../components/PartnerView.tsx', import.meta.url), 'utf8')
    expect(source).not.toMatch(/\b\d+(\.\d+)?% (off|of what)/)
  })
})

describe('one ask, and it reaches the form', () => {
  test('exactly one filled button in the section, pointing at the form', () => {
    expect(section.match(/class="partner-ref-ask"/g)?.length).toBe(1)
    expect(section).not.toContain('btn-primary')
    expect(section).toMatch(/<a href="#apply" class="partner-ref-ask"[^>]*>Ask for my invitation/)
  })

  test('the ask sits beside the deal: after the terms and conditions, before how to join', () => {
    const conditions = said.indexOf('Cancelled or refunded bookings earn nothing.')
    const ask = said.indexOf('Ask for my invitation')
    const join = said.indexOf('How to join')
    expect(conditions).toBeGreaterThan(-1)
    expect(ask).toBeGreaterThan(conditions)
    expect(join).toBeGreaterThan(ask)
  })

  test('the form can be answered as a referral partner', () => {
    expect(html).toContain('<option>Referrals: hotel, host or creator</option>')
    // Before any ask, the form is the operators' form as it was.
    expect(page).toContain('Tell us what you run.')
    expect(page).toContain('Send inquiry')
  })

  test('every answer the form offers is the form’s own wording to the spam filter', () => {
    const kinds = Array.from(html.matchAll(/<option(?: [^>]*)?>([^<]+)<\/option>/g), (m) => m[1]).filter((k) => k !== 'Choose one')
    expect(kinds).toContain('Referrals: hotel, host or creator')
    for (const kind of kinds) {
      // The subject and message the form builds for that answer, with nothing typed: nothing must be left to judge.
      expect(typedText(`Partner inquiry · ${kind}`, `Type: ${kind}`).replace(/\s+/g, ' ').trim()).toBe('')
    }
  })

  test('partners already invited find their sign-in', () => {
    expect(section).toContain('href="/referrals/login"')
    expect(said).toContain('Already a partner? Sign in')
  })

  test('the fields about the person say what they are (WCAG 1.3.5)', () => {
    expect(html).toMatch(/id="partner-name"[^>]*autoComplete="name"|autoComplete="name"[^>]*id="partner-name"/i)
    expect(html).toMatch(/id="partner-email"[^>]*autoComplete="email"|autoComplete="email"[^>]*id="partner-email"/i)
    expect(html).toMatch(/id="partner-business"[^>]*autoComplete="organization"|autoComplete="organization"[^>]*id="partner-business"/i)
  })

  test('the risk is answered at the ask', () => {
    expect(said).toContain('Free to join. Guests book and pay online, so there is nothing for you to arrange.')
  })

  test('"Who we work with" points hotels, hosts and creators to it', () => {
    expect(html).toContain('href="#referrals"')
    expect(page).toContain('Hotels, villa hosts and creators')
  })
})

describe('the rest of the page stays true', () => {
  test('only a listed experience has terms agreed one to one', () => {
    expect(page).toContain('For experiences you list with us, commission and payout terms depend on what you run')
  })

  test('the search description names the same figures', () => {
    expect(metadata.description).toContain(`your guests get ${discount} off and you earn ${rate}`)
  })

  test('no em dash anywhere the page speaks', () => {
    expect(page).not.toMatch(/—/)
    expect(String(metadata.description)).not.toMatch(/—/)
  })
})
