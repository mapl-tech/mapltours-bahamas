import { describe, test, expect } from 'vitest'
import { createPublicKey, verify } from 'node:crypto'
import nextConfig from '../../next.config.mjs'
import { SITE_HOST } from '@/lib/region'

/**
 * Chrome's WebMCP origin trial token (next.config.mjs WEBMCP_TRIAL_TOKEN), sent with every page as `Origin-Trial`.
 *
 * Chrome checks a token in silence: one for another site, another feature, a copy that lost a character, or one
 * that has run out, simply leaves `document.modelContext` off, and an agent in an ordinary Chrome finds no tools.
 * So it is checked here the way Chrome checks it.
 */

// Chrome's origin-trial public key (Chromium, components/embedder_support/origin_trials/origin_trial_policy_impl.cc).
const CHROME_TRIAL_KEY = createPublicKey({
  key: Buffer.concat([
    Buffer.from('302a300506032b6570032100', 'hex'), // the SPKI wrapping of a raw Ed25519 key
    Buffer.from('7cc4b89a93ba6ee2d0fd031dfb3266c73b72fd543a07511466aa02534e33a115', 'hex'),
  ]),
  format: 'der',
  type: 'spki',
})

async function pageHeader(name: string): Promise<string | undefined> {
  const rules = await nextConfig.headers!()
  const html = rules.find((r) => r.source === '/:path*')
  if (!html) throw new Error('no header rule for /:path*')
  return html.headers.find((h) => h.key.toLowerCase() === name.toLowerCase())?.value
}

/** A token is base64 of: version (1 byte), signature (64), payload length (4, big-endian), payload (JSON). */
function readToken(token: string) {
  const raw = Buffer.from(token, 'base64')
  if (raw.toString('base64') !== token) throw new Error('not plain base64: a character was lost or added in the copy')
  const length = raw.readUInt32BE(65)
  const payload = raw.subarray(69)
  if (payload.length !== length) throw new Error(`payload is ${payload.length} bytes, the token says ${length}`)
  // What Google signed: the version, the length and the payload, in that order.
  const signed = Buffer.concat([raw.subarray(0, 1), raw.subarray(65, 69), payload])
  return {
    version: raw[0],
    signedByGoogle: verify(null, signed, CHROME_TRIAL_KEY, raw.subarray(1, 65)),
    claims: JSON.parse(payload.toString('utf8')) as {
      origin: string; feature: string; expiry: number; isSubdomain?: boolean; isThirdParty?: boolean
    },
  }
}

describe('the WebMCP origin trial token', () => {
  test('is sent with every page', async () => {
    expect(await pageHeader('Origin-Trial')).toMatch(/^[A-Za-z0-9+/]+=*$/)
  })

  test('is whole and signed by Google', async () => {
    const t = readToken((await pageHeader('Origin-Trial'))!)
    expect([2, 3]).toContain(t.version)
    expect(t.signedByGoogle).toBe(true)
  })

  test("names this site's own address and the WebMCP feature, nothing wider", async () => {
    const { claims } = readToken((await pageHeader('Origin-Trial'))!)
    expect(claims.origin).toBe(`https://${SITE_HOST}:443`)
    expect(claims.feature).toBe('WebMCP')
    expect(claims.isSubdomain ?? false).toBe(false)
    expect(claims.isThirdParty ?? false).toBe(false)
  })

  test('has not run out (then take it out of next.config.mjs, or put in a new one if Google extended the trial)', async () => {
    const { claims } = readToken((await pageHeader('Origin-Trial'))!)
    expect(new Date(claims.expiry * 1000).getTime()).toBeGreaterThan(Date.now())
  })

  test('the check itself catches a damaged token', async () => {
    const token = (await pageHeader('Origin-Trial'))!
    const raw = Buffer.from(token, 'base64')
    raw[raw.length - 3] ^= 1 // one bit of the payload
    expect(readToken(raw.toString('base64')).signedByGoogle).toBe(false)
  })
})
