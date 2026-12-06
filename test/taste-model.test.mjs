import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeTasteProfile,
  generateAdVariants,
  generateCreativeBrief,
  benchmarkTasteModel
} from "../taste-model.js";
import { importAdCsvText } from "../scripts/import-ad-library-csv.mjs";
import { validateAgainstSchema } from "../scripts/validate-schema.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, "..");
const SCHEMA = JSON.parse(readFileSync(resolve(APP_ROOT, "schemas/ad-creative.schema.json"), "utf8"));
const SEED_ADS = JSON.parse(readFileSync(resolve(APP_ROOT, "data/public-ads-seed.json"), "utf8"));

test("public-ads-seed.json conforms strictly to schemas/ad-creative.schema.json", () => {
  assert.ok(SEED_ADS.length >= 12);
  for (const ad of SEED_ADS) {
    const errors = validateAgainstSchema(ad, SCHEMA);
    assert.deepEqual(errors, [], `Schema errors for ${ad.id}: ${errors.join(", ")}`);
  }
});

test("updates taste weights cleanly on left/right swipes and follow-up reasons", () => {
  const swipes = [
    { adId: "meta-b2b-01", decision: "like", reason: "hook" },
    { adId: "li-gtm-07", decision: "like", reason: "hook" },
    { adId: "meta-mkt-03", decision: "pass", reason: "generic" },
    { adId: "li-sales-10", decision: "pass", reason: "wrong-cta" }
  ];

  const profile = computeTasteProfile(SEED_ADS, swipes);
  const contrarian = profile.hooks.find((h) => h.key === "contrarian");
  const offer = profile.hooks.find((h) => h.key === "offer");
  const hardSellCta = profile.ctaStyles.find((c) => c.key === "hard-sell");

  assert.equal(profile.swipedCount, 4);
  assert.equal(profile.likedCount, 2);
  assert.equal(profile.passedCount, 2);
  assert.equal(contrarian.likes, 2);
  assert.equal(contrarian.tasteScore, 100);
  assert.equal(offer.passes, 2);
  assert.ok(offer.tasteScore < 0);
  assert.ok(hardSellCta.tasteScore < -60);
});

test("computes positive longevity correlation when user approves durable ads and passes short-lived hype", () => {
  const deterministicSwipes = [
    { adId: "meta-b2b-01", decision: "like", reason: "hook" },
    { adId: "li-gtm-02", decision: "like", reason: "proof" },
    { adId: "meta-mkt-03", decision: "pass", reason: "generic" },
    { adId: "ggl-sales-04", decision: "like", reason: "proof" },
    { adId: "li-events-05", decision: "like", reason: "format" },
    { adId: "meta-mkt-06", decision: "pass", reason: "weak-hook" },
    { adId: "li-gtm-07", decision: "like", reason: "hook" },
    { adId: "ggl-mkt-08", decision: "like", reason: "proof" },
    { adId: "li-sales-10", decision: "pass", reason: "wrong-cta" },
    { adId: "meta-sales-14", decision: "pass", reason: "generic" }
  ];

  const profile = computeTasteProfile(SEED_ADS, deterministicSwipes);
  assert.ok(profile.avgLikedDays > 85);
  assert.ok(profile.avgPassedDays < 20);
  assert.ok(profile.longevityCorrelation > 0.8, `Expected r > 0.8, got ${profile.longevityCorrelation}`);
  assert.equal(profile.alignmentLabel, "Strong market-longevity alignment");
});

test("generates constrained variants and deterministic Markdown creative brief from swipe sequence", () => {
  const swipes = [
    { adId: "meta-b2b-01", decision: "like", reason: "hook" },
    { adId: "li-gtm-02", decision: "like", reason: "proof" },
    { adId: "li-events-05", decision: "like", reason: "format" },
    { adId: "meta-mkt-03", decision: "pass", reason: "generic" },
    { adId: "meta-mkt-06", decision: "pass", reason: "weak-hook" }
  ];
  const profile = computeTasteProfile(SEED_ADS, swipes);
  const context = {
    offer: "Role Shift Lab Advisory",
    audience: "UK GTM Directors",
    proof: "cut creative turnaround from 9 days to 48 hours"
  };

  const variantsA = generateAdVariants(profile, context, 0);
  const variantsB = generateAdVariants(profile, context, 1);
  assert.equal(variantsA.length, 3);
  assert.notEqual(variantsA[0].headline, variantsB[0].headline);
  assert.equal(variantsA.some((v) => v.hookType === "offer"), false);

  const brief = generateCreativeBrief(profile, context, { generatedAt: "2026-12-06", variants: variantsA });
  assert.match(brief, /# PPC Creative Brief: Role Shift Lab Advisory/);
  assert.match(brief, /Swipes calibrated:\*\* 5 of 14/);
  assert.match(brief, /## Approved patterns to keep/);
  assert.match(brief, /## Guardrails to avoid/);
  assert.match(brief, /### Variant 3:/);
});

test("CSV importer produces schema-valid ad creative records", () => {
  const csv = `id,advertiser,platform,sector,headline,primaryText,cta,format,daysActive,active,startedAt
csv-1,Beacon Events,linkedin,B2B Events,"62% of event sponsors renew on proof, not slides","We audited 30 London conferences to see what drives sponsor retention.",Read benchmark,carousel,74,true,2026-09-23`;
  const ads = importAdCsvText(csv);
  assert.equal(ads.length, 1);
  assert.equal(ads[0].hookType, "data-stat");
  assert.deepEqual(validateAgainstSchema(ads[0], SCHEMA), []);
});

test("500-ad taste-model recomputation stays under a generous per-swipe ceiling", () => {
  // Generous ceiling (~100x typical) so a GC pause or a slow CI runner cannot flake the suite;
  // it still catches an accidental O(n^2) regression.
  const bench = benchmarkTasteModel(500);
  assert.equal(bench.adCount, 500);
  assert.ok(bench.avgSwipeMs < 50, `Expected average recomputation < 50 ms, got ${bench.avgSwipeMs} ms`);
});
