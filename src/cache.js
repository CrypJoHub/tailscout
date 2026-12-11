// In-memory stale-while-revalidate cache for the expensive list
// builds (/api/feed, /api/ticker). A cold build fans out to many
// GeckoTerminal calls and has been seen taking ~35s when upstream
// is slow; without this, every CDN-cache miss (and every bot
// check-channel pass that lands on one) waits for the full build.
//
// Semantics per key:
//   fresh (age < ttlMs)        -> serve cached, no upstream work
//   stale (ttlMs..staleMs)     -> serve cached IMMEDIATELY and
//                                 refresh in the background
//                                 (single-flight: concurrent stale
//                                 hits share one refresh)
//   missing / older than stale -> await the build (single-flight);
//                                 if it fails and any cached value
//                                 exists, serve that stale value
//                                 instead of erroring
// Values are the exact builder output — cached figures are real
// GeckoTerminal figures from the last successful build, never
// fabricated or interpolated. `updatedAt` in responses stays the
// build time, so staleness is always visible to consumers.
//
// Note: on Vercel this lives per function instance (warm instances
// serve stale instantly; a cold instance still builds once). It
// complements, not replaces, the CDN s-maxage/SWR headers.

const entries = new Map(); // key -> { value, at, inflight }

export async function cachedSWR(key, ttlMs, staleMs, builder, { validate } = {}) {
  const now = Date.now();
  let entry = entries.get(key);
  if (entry?.value !== undefined) {
    const age = now - entry.at;
    if (age < ttlMs) return { value: entry.value, at: entry.at, stale: false };
    if (age < staleMs) {
      refresh(key, entry, builder, validate); // background, not awaited
      return { value: entry.value, at: entry.at, stale: true };
    }
  }
  if (!entry) { entry = { value: undefined, at: 0, inflight: null }; entries.set(key, entry); }
  try {
    const value = await refresh(key, entry, builder, validate);
    return { value, at: entry.at, stale: false };
  } catch (e) {
    if (entry.value !== undefined) return { value: entry.value, at: entry.at, stale: true };
    throw e;
  }
}

function refresh(key, entry, builder, validate) {
  if (entry.inflight) return entry.inflight;
  entry.inflight = (async () => {
    try {
      const value = await builder();
      // A build that "succeeds" empty (every upstream page failed
      // soft) must not replace/poison the cache — treat as failure
      // so stale data is served instead.
      if (validate && !validate(value)) throw new Error("empty build result");
      entry.value = value;
      entry.at = Date.now();
      return value;
    } finally {
      entry.inflight = null;
    }
  })();
  // Background refreshes must never surface as unhandled rejections;
  // foreground awaiters still see the rejection via the same promise.
  entry.inflight.catch(() => {});
  return entry.inflight;
}

// Test hook / diagnostics.
export function _cacheStats() {
  return [...entries.entries()].map(([key, e]) => ({
    key, ageMs: e.value === undefined ? null : Date.now() - e.at, inflight: !!e.inflight,
  }));
}
export function _clearCache() { entries.clear(); }
