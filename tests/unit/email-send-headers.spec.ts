import { test, expect, vi } from 'vitest'

// The tour email's one-click unsubscribe and its once-only send ride on these
// two options; Resend's own record of a sent email never shows custom headers,
// so this is where they are proved.
const calls = vi.hoisted(() => [] as unknown[][])
vi.mock('resend', () => ({ Resend: class { emails = { send: async (...args: unknown[]) => { calls.push(args); return { data: { id: 'x' }, error: null } } } } }))

test('sendEmail passes headers and the idempotency key to Resend, and nothing extra without them', async () => {
  process.env.RESEND_API_KEY = 'test'
  const { sendEmail } = await import('../../lib/email/send')
  const { createElement } = await import('react')
  const headers = { 'List-Unsubscribe': '<https://mapltoursbahamas.com/api/trip-tips/unsubscribe?e=x&t=y>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
  expect((await sendEmail({ to: 'a@example.com', subject: 's', react: createElement('p', null, 'hi'), headers, idempotencyKey: 'k1' })).ok).toBe(true)
  const [payload, options] = calls[0] as [Record<string, unknown>, Record<string, unknown>]
  expect(payload.headers).toEqual(headers)
  expect(options).toEqual({ idempotencyKey: 'k1' })
  await sendEmail({ to: 'a@example.com', subject: 's', react: createElement('p', null, 'hi') })
  expect(calls[1]).toHaveLength(1)
  expect((calls[1][0] as Record<string, unknown>).headers).toBeUndefined()
})

/**
 * React writes a template in fixed blocks and leaves zero bytes at the end of one when the next character, a middle dot
 * or a curly quote, does not fit in it. Fifteen of this site's emails carried some, three of them in their plain text
 * ("Today \0· Driver update"). No email may carry one, whatever its length puts on a block's edge.
 */
test('no zero byte ever leaves in an email, in its HTML or its plain text, and no word goes with it', async () => {
  process.env.RESEND_API_KEY = 'test'
  const { sendEmail } = await import('../../lib/email/send')
  const { createElement } = await import('react')
  const { render } = await import('@react-email/render')
  const lines = Array.from({ length: 300 }, (_, i) => `Nassau ${i} ${'·’'.repeat(20)} the guest’s ride`)
  const react = createElement('div', null, ...lines.map((l) => createElement('p', null, l)))
  // The renderer really does leave them, or this test would prove nothing.
  expect(await render(react)).toContain('\u0000')
  calls.length = 0
  await sendEmail({ to: 'a@example.com', subject: 's', react })
  const sent = calls[0][0] as { html: string; text: string }
  for (const x of [sent.html, sent.text]) {
    expect(x).not.toContain('\u0000')
    for (const l of lines) expect(x).toContain(l)
  }
})
