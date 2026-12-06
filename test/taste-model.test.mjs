import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CTA_STYLE_SETS,
  DEFAULT_CONTEXT,
  HEADLINE_MAX,
  classifyCtaStyle,
  cleanContext,
  computeTasteProfile,
  correlationSignificance,
  generateAdVariants,
  generateCreativeBrief,
  mdTableCell,
  pearsonCorrelation,
  twoSidedTPValue,
  benchmarkTasteModel
} from "../taste-model.js";
import { validateAgainstSchema } from "../scripts/validate-schema.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, "..");
const SCHEMA = JSON.parse(readFileSync(resolve(APP_ROOT, "schemas/ad-creative.schema.json"), "utf8"));
const SEED_ADS = JSON.parse(readFileSync(resolve(APP_ROOT, "data/demo-ads-seed.json"), "utf8"));

const swipe = (adId, decision, reason = null) => ({ adId, decision, reason });

const TEN_SWIPES = [
  swipe("meta-b2b-01", "like", "hook"),
  swipe("li-gtm-02", "like", "proof"),
  swipe("meta-mkt-03", "pass", "generic"),
  swipe("ggl-sales-04", "like", "proof"),
  swipe("li-events-05", "like", "format"),
  swipe("meta-mkt-06", "pass", "weak-hook"),
  swipe("li-gtm-07", "like", "hook"),
  swipe("ggl-mkt-08", "like", "proof"),
  swipe("li-sales-10", "pass", "wrong-cta"),
  swipe("meta-sales-14", "pass", "generic")
];

test("demo seed conforms strictly to the ad creative schema", () => {
  assert.ok(SEED_ADS.length >= 12);
  for (const ad of SEED_ADS) {
    const errors = validateAgainstSchema(ad, SCHEMA);
    assert.deepEqual(errors, [], `Schema errors for ${ad.id}: ${errors.join(", ")}`);
  }
  assert.equal(new Set(SEED_ADS.map((a) => a.id)).size, SEED_ADS.length);
});

test("updates taste weights on swipes and follow-up reasons, with small-n shrinkage", () => {
  const profile = computeTasteProfile(SEED_ADS, [
    swipe("meta-b2b-01", "like", "hook"),
    swipe("li-gtm-07", "like", "hook"),
    swipe("meta-mkt-03", "pass", "generic"),
    swipe("li-sales-10", "pass", "wrong-cta")
  ]);
  const contrarian = profile.hooks.find((h) => h.key === "contrarian");
  const offer = profile.hooks.find((h) => h.key === "offer");
  const hardSellCta = profile.ctaStyles.find((c) => c.key === "hard-sell");

  assert.equal(profile.swipedCount, 4);
  assert.equal(profile.likedCount, 2);
  assert.equal(profile.passedCount, 2);
  assert.equal(contrarian.likes, 2);
  // 2 likes x (1 + 0.75 reason) = 3.5 over (2 + 2 prior) x 1.75 = 50, not 100.
  assert.equal(contrarian.tasteScore, 50);
  assert.equal(offer.passes, 2);
  assert.ok(offer.tasteScore < 0);
  assert.ok(hardSellCta.tasteScore < -30);
});

test("a single like is shrunk and never listed as an approved pattern", () => {
  const profile = computeTasteProfile(SEED_ADS, [swipe("meta-b2b-01", "like", "hook")]);
  const contrarian = profile.hooks.find((h) => h.key === "contrarian");
  assert.ok(contrarian.tasteScore > 0 && contrarian.tasteScore <= 35, `got ${contrarian.tasteScore}`);
  assert.deepEqual(profile.topTraits, []);
});

test("pearsonCorrelation handles n < 3 and zero variance", () => {
  assert.equal(pearsonCorrelation([1, -1], [10, 20]), null);
  assert.equal(pearsonCorrelation([1, 1, 1, 1], [10, 20, 30, 40]), null);
  assert.equal(pearsonCorrelation([1, -1, 1], [5, 5, 5]), null);
  assert.ok(Math.abs(pearsonCorrelation([1, 2, 3], [2, 4, 6]) - 1) < 1e-12);
});

test("all-approve reports no correlation and asks for both approvals and passes", () => {
  const allLikes = SEED_ADS.slice(0, 10).map((a) => swipe(a.id, "like"));
  const profile = computeTasteProfile(SEED_ADS, allLikes);
  assert.equal(profile.longevityCorrelation, null);
  assert.equal(profile.alignmentStatus, "no-variance");
  assert.equal(profile.alignmentLabel, "Needs both approvals and passes");
  assert.equal(profile.longevityGapDays, null);
});

test("r is withheld below n = 8 or fewer than 3 per class, but the gap is reported", () => {
  const few = computeTasteProfile(SEED_ADS, TEN_SWIPES.slice(0, 5));
  assert.equal(few.longevityCorrelation, null);
  assert.equal(few.alignmentStatus, "insufficient");
  assert.equal(typeof few.longevityGapDays, "number");

  // 9 swipes but only 2 passes.
  const lopsided = computeTasteProfile(SEED_ADS, [
    ...SEED_ADS.filter((a) => a.daysActive > 50).slice(0, 7).map((a) => swipe(a.id, "like")),
    swipe("meta-mkt-03", "pass"),
    swipe("li-sales-10", "pass")
  ]);
  assert.equal(lopsided.swipedCount, 9);
  assert.equal(lopsided.longevityCorrelation, null);
  assert.equal(lopsided.alignmentStatus, "insufficient");
});

test("significant alignment is labelled from the t-test p-value", () => {
  const profile = computeTasteProfile(SEED_ADS, TEN_SWIPES);
  assert.ok(profile.avgLikedDays > 85);
  assert.ok(profile.avgPassedDays < 20);
  assert.ok(profile.longevityCorrelation > 0.8, `Expected r > 0.8, got ${profile.longevityCorrelation}`);
  assert.ok(profile.correlationPValue < 0.05);
  assert.equal(profile.alignmentStatus, "significant");
  assert.match(profile.alignmentLabel, /^Significant: approvals skew to longer-running ads/);
  assert.equal(profile.longevityGapDays, profile.avgLikedDays - profile.avgPassedDays);
});

test("weak alignment is labelled not significant instead of a fixed cutoff", () => {
  // Mixed picks: 4 durable + 1 short approved, 3 durable + 2 short passed.
  const profile = computeTasteProfile(SEED_ADS, [
    swipe("meta-b2b-01", "like"),
    swipe("li-gtm-02", "like"),
    swipe("ggl-sales-04", "like"),
    swipe("li-events-05", "like"),
    swipe("meta-mkt-03", "like"),
    swipe("li-gtm-07", "pass"),
    swipe("ggl-mkt-08", "pass"),
    swipe("meta-ops-09", "pass"),
    swipe("meta-mkt-06", "pass"),
    swipe("li-sales-10", "pass")
  ]);
  assert.notEqual(profile.longevityCorrelation, null);
  assert.ok(profile.correlationPValue >= 0.05, `p = ${profile.correlationPValue}`);
  assert.equal(profile.alignmentStatus, "not-significant");
  assert.match(profile.alignmentLabel, /^Not significant \(p = 0\.\d{3}, n = 10\)$/);
});

test("t-distribution p-values match textbook critical values", () => {
  assert.ok(Math.abs(twoSidedTPValue(2.228, 10) - 0.05) < 1e-3);
  assert.ok(Math.abs(twoSidedTPValue(12.706, 1) - 0.05) < 1e-3);
  assert.ok(Math.abs(twoSidedTPValue(2.306, 8) - 0.05) < 1e-3);
  assert.equal(twoSidedTPValue(0, 5), 1);
  assert.deepEqual(correlationSignificance(1, 10).p, 0);
  assert.deepEqual(correlationSignificance(null, 10), { t: null, p: null });
});

test("CTA classifier uses word boundaries and agrees with its own CTA sets", () => {
  for (const [style, ctas] of Object.entries(CTA_STYLE_SETS)) {
    for (const cta of ctas) assert.equal(classifyCtaStyle(cta), style, cta);
  }
  assert.equal(classifyCtaStyle("For buyers"), "soft-explore");
  assert.equal(classifyCtaStyle("Restart the tour"), "soft-explore");
  assert.equal(classifyCtaStyle("Book a demo"), "hard-sell");
  assert.equal(classifyCtaStyle("Sign up now"), "hard-sell");
  assert.equal(classifyCtaStyle("Download checklist"), "proof-first");
  assert.equal(classifyCtaStyle("View case study"), "proof-first");
  assert.equal(classifyCtaStyle("Watch free video"), "soft-explore");
  assert.equal(classifyCtaStyle(""), "soft-explore");
});

test("generates variants only from approved hooks and cycles on regenerate", () => {
  const swipes = [
    swipe("meta-b2b-01", "like", "hook"),
    swipe("li-gtm-02", "like", "format"),
    swipe("li-events-05", "like", "format"),
    swipe("meta-mkt-03", "pass", "weak-hook"),
    swipe("meta-mkt-06", "pass", "weak-hook")
  ];
  const profile = computeTasteProfile(SEED_ADS, swipes);
  const context = { offer: "Role Shift Lab Advisory", audience: "UK GTM Directors", proof: "cut creative turnaround from 9 days to 48 hours" };

  const seen = new Set();
  for (let seed = 0; seed < 4; seed++) {
    const variants = generateAdVariants(profile, context, seed);
    assert.equal(variants.length, 3);
    for (const v of variants) {
      assert.notEqual(v.hookType, "offer");
      assert.notEqual(v.hookType, "curiosity");
      seen.add(v.headline);
    }
  }
  assert.ok(seen.size >= 9, `regenerate should cycle templates, saw ${seen.size} headlines`);
  const avoided = new Set(profile.avoidTraits.filter((t) => t.axis === "hook").map((t) => t.key));
  for (const v of generateAdVariants(profile, context, 0)) assert.equal(avoided.has(v.hookType), false);

  const brief = generateCreativeBrief(profile, context, { generatedAt: "2026-12-06", variants: generateAdVariants(profile, context, 0) });
  assert.match(brief, /# PPC Creative Brief: Role Shift Lab Advisory/);
  assert.match(brief, /Swipes calibrated:\*\* 5 of 14/);
  assert.match(brief, /## Approved patterns to keep/);
  assert.match(brief, /## Guardrails to avoid/);
  assert.match(brief, /### Variant 3:/);
  assert.match(brief, /still running/);
});

test("empty state: no variants when nothing is approved", () => {
  assert.deepEqual(generateAdVariants(computeTasteProfile(SEED_ADS, []), {}), []);
  const allPass = computeTasteProfile(SEED_ADS, SEED_ADS.map((a) => swipe(a.id, "pass", "generic")));
  assert.deepEqual(generateAdVariants(allPass, {}), []);
  const brief = generateCreativeBrief(allPass, {}, { generatedAt: "2026-12-06" });
  assert.match(brief, /Approve at least one ad to generate variants/);
});

test("specificity answers change the generated copy", () => {
  const base = [swipe("meta-b2b-01", "like", "hook"), swipe("li-gtm-07", "like", "hook"), swipe("meta-mkt-03", "pass", "weak-hook")];
  const neutral = computeTasteProfile(SEED_ADS, base);
  const specific = computeTasteProfile(SEED_ADS, [...base, swipe("li-gtm-02", "like", "proof")]);
  const plain = computeTasteProfile(SEED_ADS, [...base.slice(0, 2), swipe("meta-mkt-03", "pass", "generic")]);
  assert.equal(neutral.specificityBias, 0);
  assert.ok(specific.specificityBias > 0);
  assert.ok(plain.specificityBias < 0);

  const ctx = { proof: "reduced churn by 20%" };
  const all = (profile) => [0, 1, 2, 3].flatMap((s) => generateAdVariants(profile, ctx, s));

  for (const v of all(specific)) {
    assert.equal(v.tone, "proof");
    assert.ok(v.headline.includes("reduced churn by 20%") || v.headline.includes("Reduced churn by 20%"), v.headline);
  }
  // Data/case-study hooks lead when the user favours specificity.
  assert.equal(generateAdVariants(specific, ctx, 0)[0].hookType, "data-stat");

  assert.ok(all(plain).every((v) => v.tone !== "bold"));
  assert.ok(all(neutral).some((v) => v.tone === "bold"));
  assert.notDeepEqual(all(neutral).map((v) => v.headline), all(plain).map((v) => v.headline));
});

test("templates stay grammatical with odd inputs", () => {
  const profile = computeTasteProfile(SEED_ADS, SEED_ADS.map((a) => swipe(a.id, "like")));
  const contexts = [
    { offer: "Churn Clinic", audience: "your CFO", proof: "reduced churn by 20%." },
    { offer: "   ", audience: "\t", proof: "  \n " },
    { offer: "  Pipeline   Lab ", audience: "a single RevOps lead", proof: "doubled reply rates" },
    { offer: "A".repeat(150), audience: "B".repeat(120), proof: "C".repeat(200) }
  ];
  for (const ctx of contexts) {
    for (let seed = 0; seed < 4; seed++) {
      for (const v of generateAdVariants(profile, ctx, seed)) {
        const text = `${v.headline} ${v.primaryText}`;
        assert.doesNotMatch(text, /\bto (reduced|cut|doubled|C{5})/i, text);
        assert.doesNotMatch(text, /\b(do not need|use to|proven to|real market evidence)\b/i, text);
        assert.doesNotMatch(text, /\b(evals?|pipeline that|fatigue in 14 days|half the ads)\b/i, text);
        assert.doesNotMatch(text, /\.\./, text);
        assert.doesNotMatch(text, /\s{2,}/, text);
        assert.ok(v.headline.length <= HEADLINE_MAX, `${v.headline.length} chars`);
      }
    }
  }

  const blank = generateAdVariants(profile, contexts[1], 0);
  assert.ok(blank.every((v) => !/undefined|^\s|\s$/.test(v.headline)));
  assert.deepEqual(cleanContext(contexts[1]), DEFAULT_CONTEXT);
  assert.equal(cleanContext(contexts[0]).proof, "reduced churn by 20%");

  const long = generateAdVariants(profile, contexts[3], 2);
  assert.ok(long.some((v) => v.warnings.length && /cut to 90/.test(v.warnings[0])));
  assert.ok(long.some((v) => v.headline.endsWith("…")));
});

test("Markdown export escapes pipes and newlines in table cells", () => {
  assert.equal(mdTableCell("a | b\nc"), "a \\| b c");
  const profile = computeTasteProfile(SEED_ADS, [swipe("meta-b2b-01", "like")]);
  profile.hooks[0] = { ...profile.hooks[0], label: "Bad | label\nwith newline" };
  const brief = generateCreativeBrief(profile, { offer: "Line one\nline two" }, { generatedAt: "2026-12-06" });
  assert.match(brief, /\| Bad \\\| label with newline \|/);
  assert.match(brief, /^# PPC Creative Brief: Line one line two$/m);
});

test("500-ad taste-model recomputation stays under a generous per-swipe ceiling", () => {
  // Generous ceiling (~100x typical) so a GC pause or a slow CI runner cannot flake the suite;
  // it still catches an accidental O(n^2) regression.
  const bench = benchmarkTasteModel(500);
  assert.equal(bench.adCount, 500);
  assert.ok(bench.avgSwipeMs < 50, `Expected average recomputation < 50 ms, got ${bench.avgSwipeMs} ms`);
});
