import { describe, expect, test } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { INDEXNOW_KEY, INDEXNOW_KEY_LOCATION, INDEXNOW_MAX_URLS, indexNowAnswer, indexNowBody, ownUrls } from '@/lib/indexnow'
import { SITE_HOST, SITE_ORIGIN } from '@/lib/region'

/**
 * IndexNow (lib/indexnow, scripts/indexnow-submit.mts): the key file the engines read must hold the key and
 * nothing else, it must be served from this site's root, and a submission names this site's own pages only
 * (IndexNow refuses another host's, and this site never speaks for a sister's).
 */
const PUBLIC = path.join(process.cwd(), 'public')

describe('IndexNow key', () => {
  test('is a key IndexNow accepts (8 to 128 letters, digits or dashes)', () => {
    expect(INDEXNOW_KEY).toMatch(/^[A-Za-z0-9-]{8,128}$/)
  })

  test('has no capital letter, so the middleware serves its file as it is', () => {
    // middleware.ts sends any address whose first segment has a capital to its lowercase twin (308): a key with a
    // capital would put its file behind a redirect, where IndexNow's check expects the file itself.
    expect(INDEXNOW_KEY).toBe(INDEXNOW_KEY.toLowerCase())
    const middleware = fs.readFileSync(path.join(process.cwd(), 'middleware.ts'), 'utf8')
    expect(middleware).toMatch(/if \(\/\[A-Z\]\/\.test\(first\)\)/)
  })

  test('its file at the site root holds the key and nothing else', () => {
    const file = path.join(PUBLIC, `${INDEXNOW_KEY}.txt`)
    expect(fs.existsSync(file)).toBe(true)
    expect(fs.readFileSync(file, 'utf8')).toBe(INDEXNOW_KEY)
  })

  test('there is one key file, so a stale key cannot linger beside the live one', () => {
    const keyFiles = fs.readdirSync(PUBLIC).filter((f) => /^[a-f0-9]{32}\.txt$/.test(f))
    expect(keyFiles).toEqual([`${INDEXNOW_KEY}.txt`])
  })

  test('is named on this site, and is this site\u2019s own key: a sister\u2019s would speak for both', () => {
    expect(INDEXNOW_KEY_LOCATION).toBe(`${SITE_ORIGIN}/${INDEXNOW_KEY}.txt`)
    expect(INDEXNOW_KEY).not.toBe('3684c4bab7b67b5941d6ff4b38d99056') // MAPL Tours Dominican Republic's
  })
})

describe('IndexNow submissions', () => {
  test('keep this site’s own https pages only, once each', () => {
    expect(
      ownUrls([
        `${SITE_ORIGIN}/transfers`,
        `${SITE_ORIGIN}/transfers`,
        `http://${SITE_HOST}/explore`,
        `https://www.${SITE_HOST}/explore`,
        'https://mapltours.com/transfers',
        'https://mapltoursdr.com/transfers',
        'not an address',
        `  ${SITE_ORIGIN}/explore  `,
      ]),
    ).toEqual([`${SITE_ORIGIN}/transfers`, `${SITE_ORIGIN}/explore`])
  })

  test('name this host, this key and its file', () => {
    const body = indexNowBody([`${SITE_ORIGIN}/`, 'https://mapltours.com/', 'https://mapltoursdr.com/'])
    expect(body).toEqual({ host: SITE_HOST, key: INDEXNOW_KEY, keyLocation: INDEXNOW_KEY_LOCATION, urlList: [`${SITE_ORIGIN}/`] })
  })

  test('stop at IndexNow’s 10,000 addresses', () => {
    const many = Array.from({ length: INDEXNOW_MAX_URLS + 5 }, (_, i) => `${SITE_ORIGIN}/p/${i}`)
    expect(indexNowBody(many).urlList).toHaveLength(INDEXNOW_MAX_URLS)
  })

  test('read IndexNow’s answers in words', () => {
    expect(indexNowAnswer(200)).toBe('accepted')
    expect(indexNowAnswer(202)).toMatch(/^accepted/)
    expect(indexNowAnswer(403)).toMatch(/key file/)
    expect(indexNowAnswer(422)).toMatch(/not on this host/)
    expect(indexNowAnswer(500)).toMatch(/unexpected/)
  })
})
