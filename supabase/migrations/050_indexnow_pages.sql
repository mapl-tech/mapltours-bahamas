-- ============================================
-- MAPL Tours Bahamas: what IndexNow was last told of each page
--
-- After each deploy, and once a day, app/api/indexnow reads every page in the
-- sitemap and fingerprints what a search engine reads there (lib/indexnow
-- pageFingerprint: the title, the description, the robots rule, the canonical,
-- the structured data and the words, never the build's own file names). A
-- page whose fingerprint is new or changed, or that left the sitemap, is sent
-- to IndexNow; the rest are not, as IndexNow asks ("Do not resubmit unchanged
-- URLs"). A row's fingerprint moves only once IndexNow has taken the page, so
-- a refused or failed submission is tried again by the next run.
-- Service role only.
-- ============================================

create table if not exists public.indexnow_pages (
  url          text primary key check (char_length(url) between 1 and 500),
  fingerprint  text not null check (char_length(fingerprint) between 1 and 64),
  -- When this job last sent the page to IndexNow; null for a page it has only
  -- recorded (its first run records every page and sends none).
  submitted_at timestamptz,
  -- When a run last read the page.
  seen_at      timestamptz not null default now()
);

comment on table public.indexnow_pages is
  'Each sitemap page''s content fingerprint as IndexNow was last told of it (app/api/indexnow). Service role only.';

alter table public.indexnow_pages enable row level security;
revoke all on public.indexnow_pages from anon, authenticated;
