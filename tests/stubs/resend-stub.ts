/**
 * Resend, as far as its idempotency keys go (resend.com/docs/dashboard/emails/idempotency-keys, read Dec 21 2026): for a
 * day, the same key with the same email is answered with the first one's number and nothing is delivered; the same key
 * with another email is refused. A test that only counts calls to `sendEmail` cannot see an email that never arrives.
 */
export interface Delivered { to: string; subject: string; html: string; text: string }

export function resendStub() {
  const kept = new Map<string, { body: string; id: string }>()
  const state = {
    delivered: [] as Delivered[],
    /** What the next sends meet: 'refused' is not taken, 'lost' is taken and the answer never comes. */
    trouble: [] as ('refused' | 'lost')[],
    reset() { kept.clear(); state.delivered.length = 0; state.trouble.length = 0 },
    Resend: class {
      emails = {
        send: async (email: { to: string | string[]; subject: string; html: string; text: string }, o?: { idempotencyKey?: string }) => {
          const how = state.trouble.shift()
          if (how === 'refused') return { data: null, error: { message: 'Internal server error' } }
          const body = JSON.stringify(email)
          const first = o?.idempotencyKey ? kept.get(o.idempotencyKey) : undefined
          if (first && first.body !== body) return { data: null, error: { message: 'invalid_idempotent_request' } }
          const id = first?.id ?? `em_${state.delivered.length + 1}`
          if (!first) {
            state.delivered.push({ to: String(email.to), subject: email.subject, html: email.html, text: email.text })
            if (o?.idempotencyKey) kept.set(o.idempotencyKey, { body, id })
          }
          return how === 'lost' ? { data: null, error: { message: 'socket hang up' } } : { data: { id }, error: null }
        },
      }
    },
  }
  return state
}
