'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useHydrated } from './use-hydrated'

/**
 * Stale-while-revalidate cache backed by localStorage.
 *
 * Pattern: read from cache synchronously on mount (instant paint) → kick off
 * a background fetch → write the fresh value back to cache and state. Callers
 * see cached data immediately on repeat visits and the network update lands
 * silently a moment later.
 *
 * Except while hydrating: the server has no cache, so a component in the
 * server HTML first renders exactly what the server did and picks the cache
 * up in its mount effect a frame later. Reading it during hydration broke
 * one tour page on every repeat visit (Oct 6 2026): its one cached
 * comment rendered where the server had sent "No comments yet", and React
 * threw away the page's server HTML (#418, #423, #425) and drew it again.
 *
 * Cache entries are versioned + expiry-stamped. Anything older than `maxAge`
 * is still shown (the whole point is "stale-while-revalidate") but a
 * background fetch is guaranteed to run.
 */

const CACHE_PREFIX = 'mapl:cache:v1:'
const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000 // 5 min soft TTL

interface CacheEntry<T> {
  data: T
  ts: number
}

function readCache<T>(key: string): CacheEntry<T> | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return null
    return JSON.parse(raw) as CacheEntry<T>
  } catch {
    return null
  }
}

function writeCache<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return
  try {
    const entry: CacheEntry<T> = { data, ts: Date.now() }
    window.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry))
  } catch {
    // Quota exceeded or storage disabled, degrade silently
  }
}

export function clearCache(keyPrefix?: string): void {
  if (typeof window === 'undefined') return
  try {
    const prefix = CACHE_PREFIX + (keyPrefix ?? '')
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i)
      if (k && k.startsWith(prefix)) window.localStorage.removeItem(k)
    }
  } catch {
    // ignore
  }
}

interface UseSwrCacheOptions {
  /** Skip running the fetcher (e.g. awaiting auth). Cached data still shows. */
  enabled?: boolean
  /** How long until entries are considered "stale enough" to always revalidate. */
  maxAge?: number
}

export interface SwrCacheResult<T> {
  data: T | null
  /** True only on the *first ever* load with no cache available. */
  loading: boolean
  /** True whenever a background revalidation is in flight. */
  revalidating: boolean
  error: unknown
  /** Force a revalidation bypassing the TTL check. */
  refresh: () => Promise<void>
  /** Optimistically update the cached value (and persist it). */
  mutate: (updater: T | ((prev: T | null) => T)) => void
}

export function useSwrCache<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options: UseSwrCacheOptions = {}
): SwrCacheResult<T> {
  const { enabled = true, maxAge = DEFAULT_MAX_AGE_MS } = options

  // Read cache synchronously during render so the first paint has data,
  // unless this render must match the server's (see the header).
  const hydrated = useHydrated()
  const [data, setData] = useState<T | null>(() => (hydrated && key ? readCache<T>(key)?.data ?? null : null))
  const [loading, setLoading] = useState<boolean>(() => {
    if (!key || !enabled) return false
    return hydrated ? readCache<T>(key) === null : true
  })
  const [revalidating, setRevalidating] = useState(false)
  const [error, setError] = useState<unknown>(null)

  // Keep the latest fetcher in a ref so the revalidation effect doesn't
  // re-run every render when consumers pass an inline closure.
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  // Track the latest key so an in-flight fetch for a stale key (e.g. the
  // comments key after the user scrolled to a different reel, or the like
  // key after login) can't resolve last and clobber the current key's
  // state. We still write the resolved data to ITS OWN cache entry.
  const latestKeyRef = useRef(key)
  latestKeyRef.current = key

  const revalidate = useCallback(async () => {
    if (!key) return
    const requestKey = key
    setRevalidating(true)
    try {
      const fresh = await fetcherRef.current()
      writeCache(requestKey, fresh)
      if (latestKeyRef.current !== requestKey) return // key changed mid-flight, drop
      setData(fresh)
      setError(null)
    } catch (err) {
      if (latestKeyRef.current !== requestKey) return
      // Surface fetch failures, "nothing shows up" is the worst possible UX.
      console.error(`[swr-cache] fetch failed for "${requestKey}"`, err)
      setError(err)
    } finally {
      if (latestKeyRef.current === requestKey) {
        setRevalidating(false)
        setLoading(false)
      }
    }
  }, [key])

  useEffect(() => {
    if (!key || !enabled) return
    const cached = readCache<T>(key)
    setData(cached?.data ?? null)
    // If cache is empty or older than maxAge, revalidate. Otherwise still
    // revalidate in the background, that's the whole SWR contract.
    const _needsRefresh = !cached || Date.now() - cached.ts > maxAge
    void _needsRefresh // kept for readability; we always revalidate below
    setLoading(cached === null)
    revalidate()
  }, [key, enabled, maxAge, revalidate])

  const mutate = useCallback(
    (updater: T | ((prev: T | null) => T)) => {
      setData((prev) => {
        const next = typeof updater === 'function'
          ? (updater as (p: T | null) => T)(prev)
          : updater
        if (key) writeCache(key, next)
        return next
      })
    },
    [key]
  )

  return { data, loading, revalidating, error, refresh: revalidate, mutate }
}
