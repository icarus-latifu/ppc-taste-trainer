// Persisted-session helpers: versioned payload, defensive sanitiser and seeded deck shuffle.
// Pure functions (no DOM) so they run in the browser and under node --test.
import { validateAgainstSchema } from "./scripts/validate-schema.mjs";
import { DEFAULT_CONTEXT, getFollowUpQuestion } from "./taste-model.js";

export const STATE_VERSION = 2;
export const STORAGE_KEY = "ppc-taste-trainer";
export const LEGACY_STORAGE_KEYS = ["ppc-taste-trainer-v1"];

const DECISIONS = new Set(["like", "pass"]);
const REASON_IDS = new Set(
  ["like", "pass"].flatMap((d) => getFollowUpQuestion({}, d).options.map((o) => o.id))
);
const MAX_CONTEXT_LENGTH = 500;
const MAX_LABEL_LENGTH = 120;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Small deterministic PRNG (mulberry32). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle driven by a 32-bit seed; same seed, same order. */
export function seededShuffle(items, seed) {
  const out = [...items];
  const rand = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function newDeckSeed() {
  return Math.floor(Math.random() * 4294967296) >>> 0;
}

export function isValidDeckSeed(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function sanitizeSwipes(rawSwipes) {
  if (!Array.isArray(rawSwipes)) return [];
  const seen = new Set();
  const swipes = [];
  for (const s of rawSwipes) {
    if (!isPlainObject(s) || typeof s.adId !== "string" || !s.adId || !DECISIONS.has(s.decision)) continue;
    if (seen.has(s.adId)) continue;
    seen.add(s.adId);
    swipes.push({
      adId: s.adId,
      decision: s.decision,
      reason: typeof s.reason === "string" && REASON_IDS.has(s.reason) ? s.reason : null
    });
  }
  return swipes;
}

function sanitizeCustomAds(rawAds, schema) {
  if (!Array.isArray(rawAds) || !rawAds.length) return null;
  const ids = new Set();
  for (const ad of rawAds) {
    if (!isPlainObject(ad) || typeof ad.id !== "string" || ids.has(ad.id)) return null;
    ids.add(ad.id);
    if (schema && validateAgainstSchema(ad, schema).length) return null;
  }
  return rawAds;
}

function sanitizeContext(rawContext) {
  const ctx = { ...DEFAULT_CONTEXT };
  if (!isPlainObject(rawContext)) return ctx;
  for (const key of Object.keys(DEFAULT_CONTEXT)) {
    const v = rawContext[key];
    if (typeof v === "string" && v.length <= MAX_CONTEXT_LENGTH) ctx[key] = v;
  }
  return ctx;
}

/**
 * Validate a parsed localStorage payload. Returns null when it is not a v2 object;
 * otherwise a clean session where every malformed piece is dropped or defaulted.
 * `droppedCustomAds` is true when an imported deck failed validation (swipes are cleared with it).
 */
export function sanitizeSavedState(raw, { schema = null } = {}) {
  if (!isPlainObject(raw) || raw.v !== STATE_VERSION) return null;

  const hadCustomAds = raw.customAds !== null && raw.customAds !== undefined;
  const customAds = sanitizeCustomAds(raw.customAds, schema);
  const droppedCustomAds = hadCustomAds && !customAds;

  return {
    customAds,
    droppedCustomAds,
    sourceLabel:
      customAds && typeof raw.sourceLabel === "string" && raw.sourceLabel.trim() && raw.sourceLabel.length <= MAX_LABEL_LENGTH
        ? raw.sourceLabel
        : null,
    swipes: droppedCustomAds ? [] : sanitizeSwipes(raw.swipes),
    context: sanitizeContext(raw.context),
    seedOffset: Number.isSafeInteger(raw.seedOffset) && raw.seedOffset >= 0 ? raw.seedOffset : 0,
    deckSeed: isValidDeckSeed(raw.deckSeed) ? raw.deckSeed : null
  };
}

/** Keep only swipes that point at ads in the current deck. */
export function filterSwipesForAds(swipes, ads) {
  const ids = new Set(ads.map((a) => a.id));
  return swipes.filter((s) => ids.has(s.adId));
}

export function buildPersistedState({ customAds, sourceLabel, swipes, context, seedOffset, deckSeed }) {
  return { v: STATE_VERSION, customAds: customAds || null, sourceLabel, swipes, context, seedOffset, deckSeed };
}
