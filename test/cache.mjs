// SWR cache verification (no network): node test/cache.mjs
import assert from "node:assert/strict";
import { cachedSWR, _clearCache } from "../src/cache.js";

const delay = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
let passed = 0;
const ok = (n) => { passed++; console.log(`  ✓ ${n}`); };

// Cold build awaited once; concurrent callers share the flight.
{
  _clearCache();
  let builds = 0;
  const builder = () => { builds++; return delay(120, ["a"]); };
  const t0 = Date.now();
  const [r1, r2] = await Promise.all([
    cachedSWR("k", 1_000, 5_000, builder), cachedSWR("k", 1_000, 5_000, builder)]);
  assert.equal(builds, 1); assert.deepEqual(r1.value, ["a"]); assert.equal(r1.stale, false);
  assert.ok(Date.now() - t0 < 300);
  // Fresh hit: instant, no rebuild.
  const t1 = Date.now();
  const r3 = await cachedSWR("k", 1_000, 5_000, builder);
  assert.equal(builds, 1); assert.ok(Date.now() - t1 < 20);
  ok("cold build single-flight, fresh hit instant");
}

// Stale hit returns immediately, refresh lands in background.
{
  _clearCache();
  let builds = 0;
  const builder = () => { builds++; return delay(builds === 1 ? 10 : 200, [`v${builds}`]); };
  await cachedSWR("k", 50, 5_000, builder);
  await delay(70);
  const t0 = Date.now();
  const stale = await cachedSWR("k", 50, 5_000, builder);
  assert.deepEqual(stale.value, ["v1"]); assert.equal(stale.stale, true);
  assert.ok(Date.now() - t0 < 50, "stale served without waiting for slow rebuild");
  await delay(250);
  const fresh = await cachedSWR("k", 5_000, 10_000, builder);
  assert.deepEqual(fresh.value, ["v2"]); assert.equal(builds, 2);
  ok("stale-while-revalidate: instant stale, background refresh");
}

// Builder failure past stale window serves last good value; with no
// cached value the error propagates (never fabricates data).
{
  _clearCache();
  await cachedSWR("k", 10, 30, async () => ["good"]);
  await delay(50);
  const r = await cachedSWR("k", 10, 30, async () => { throw new Error("upstream down"); });
  assert.deepEqual(r.value, ["good"]); assert.equal(r.stale, true);
  await assert.rejects(
    () => cachedSWR("never", 10, 30, async () => { throw new Error("upstream down"); }),
    /upstream down/);
  ok("upstream failure serves stale; no cache -> error, no fabrication");
}


// Empty build never poisons cache.
{
  _clearCache();
  await cachedSWR("k", 10, 30, async () => ["good"], { validate: (v) => v.length > 0 });
  await delay(50);
  const r = await cachedSWR("k", 10, 30, async () => [], { validate: (v) => v.length > 0 });
  assert.deepEqual(r.value, ["good"]); assert.equal(r.stale, true);
  ok("empty build rejected, stale served");
}

console.log(`\nAll ${passed} cache checks passed.`);
