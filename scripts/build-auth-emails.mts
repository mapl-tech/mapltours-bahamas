/**
 * Renders the emails Supabase Auth sends (emails/AuthEmail.tsx) into supabase/templates, which
 * scripts/setup-supabase.mjs uploads with their subjects. After changing their words or the email layout:
 *
 *   npx tsx scripts/build-auth-emails.mts && node scripts/setup-supabase.mjs
 *
 * tests/unit/auth-emails.spec.tsx fails while the files are older than the component, and each January, when the
 * footer's year moves on.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'

// The root tsconfig keeps JSX for Next ("preserve"), so tsx compiles the email templates to React.createElement
// with React taken from the global scope (the templates, like every email here, do not import it). The test
// renders through Vitest's own transform and must match these files to the byte.
;(globalThis as unknown as { React: typeof React }).React = React
const { renderAuthEmails, LINK_LIFETIME_HOURS } = await import('../emails/AuthEmail')

const DIR = fileURLToPath(new URL('../supabase/templates/', import.meta.url))
fs.mkdirSync(DIR, { recursive: true })
const out = await renderAuthEmails()
for (const [kind, { html }] of Object.entries(out)) fs.writeFileSync(path.join(DIR, `${kind}.html`), html)
const subjects = Object.fromEntries(Object.entries(out).map(([kind, { subject }]) => [kind, subject]))
fs.writeFileSync(path.join(DIR, 'subjects.json'), `${JSON.stringify(subjects, null, 2)}\n`)
// What the emails say about a link's life, for scripts/setup-supabase.mjs to set on the project.
fs.writeFileSync(path.join(DIR, 'meta.json'), `${JSON.stringify({ linkLifetimeSeconds: LINK_LIFETIME_HOURS * 3600 }, null, 2)}\n`)
console.log(`Wrote ${Object.keys(out).length} auth emails to supabase/templates`)
