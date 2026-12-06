import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_CONTEXT } from "../taste-model.js";
import {
  STATE_VERSION,
  buildPersistedState,
  filterSwipesForAds,
  sanitizeSavedState,
  seededShuffle
} from "../state-store.js";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA = JSON.parse(readFileSync(resolve(APP_ROOT, "schemas/ad-creative.schema.json"), "utf8"));
const SEED_ADS = JSON.parse(readFileSync(resolve(APP_ROOT, "data/demo-ads-seed.json"), "utf8"));

test("rejects unversioned, legacy and non-object payloads", () => {
  for (const raw of [null, undefined, 42, "x", [], { swipes: [] }, { v: 1, swipes: [] }]) {
    assert.equal(sanitizeSavedState(raw), null);
  }
});

test("drops malformed swipes such as swipes:[null] instead of crashing", () => {
  const saved = sanitizeSavedState({
    v: STATE_VERSION,
    swipes: [
      null,
      42,
      { adId: "a", decision: "like", reason: "proof" },
      { adId: "a", decision: "pass" },
      { adId: "b", decision: "maybe" },
      { adId: "c", decision: "pass", reason: "<script>" },
      { decision: "like" }
    ]
  });
  assert.deepEqual(saved.swipes, [
    { adId: "a", decision: "like", reason: "proof" },
    { adId: "c", decision: "pass", reason: null }
  ]);
  assert.deepEqual(saved.context, DEFAULT_CONTEXT);
  assert.equal(saved.seedOffset, 0);
  assert.equal(saved.deckSeed, null);
});

test("sanitises context, seedOffset and deckSeed types", () => {
  const saved = sanitizeSavedState({
    v: STATE_VERSION,
    swipes: "nope",
    context: { offer: 5, audience: "CFOs", proof: "x".repeat(5000) },
    seedOffset: -3,
    deckSeed: 2 ** 40
  });
  assert.deepEqual(saved.swipes, []);
  assert.deepEqual(saved.context, { ...DEFAULT_CONTEXT, audience: "CFOs" });
  assert.equal(saved.seedOffset, 0);
  assert.equal(saved.deckSeed, null);
});

test("restored customAds are validated against the schema", () => {
  const good = SEED_ADS.slice(0, 3);
  const ok = sanitizeSavedState(
    { v: STATE_VERSION, customAds: good, sourceLabel: "mine.csv", swipes: [{ adId: good[0].id, decision: "like" }], deckSeed: 7 },
    { schema: SCHEMA }
  );
  assert.equal(ok.customAds, good);
  assert.equal(ok.sourceLabel, "mine.csv");
  assert.equal(ok.deckSeed, 7);
  assert.equal(ok.droppedCustomAds, false);

  for (const customAds of [
    [{ ...good[0], libraryUrl: "javascript:alert(1)" }],
    [{ ...good[0], daysActive: "NaN" }],
    [good[0], good[0]],
    [null],
    "not-an-array"
  ]) {
    const bad = sanitizeSavedState(
      { v: STATE_VERSION, customAds, swipes: [{ adId: good[0].id, decision: "like" }] },
      { schema: SCHEMA }
    );
    assert.equal(bad.customAds, null);
    assert.equal(bad.droppedCustomAds, true);
    assert.deepEqual(bad.swipes, []);
  }
});

test("round-trips a persisted state and filters swipes to the current deck", () => {
  const payload = buildPersistedState({
    customAds: null,
    sourceLabel: "Demo library",
    swipes: [{ adId: "meta-b2b-01", decision: "like", reason: null }, { adId: "gone", decision: "pass", reason: null }],
    context: DEFAULT_CONTEXT,
    seedOffset: 2,
    deckSeed: 123
  });
  const saved = sanitizeSavedState(JSON.parse(JSON.stringify(payload)), { schema: SCHEMA });
  assert.equal(payload.v, 2);
  assert.equal(saved.seedOffset, 2);
  assert.deepEqual(filterSwipesForAds(saved.swipes, SEED_ADS).map((s) => s.adId), ["meta-b2b-01"]);
});

test("seeded shuffle is stable per seed and is a permutation", () => {
  const ids = SEED_ADS.map((a) => a.id);
  const a = seededShuffle(ids, 42);
  assert.deepEqual(seededShuffle(ids, 42), a);
  assert.notDeepEqual(seededShuffle(ids, 43), a);
  assert.notDeepEqual(a, ids);
  assert.deepEqual([...a].sort(), [...ids].sort());
});
