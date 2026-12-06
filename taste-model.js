export const HOOK_LABELS = {
  "contrarian": "Contrarian angle",
  "data-stat": "Data & benchmark",
  "pain-point": "Direct pain point",
  "social-proof": "Case-study proof",
  "curiosity": "Curiosity gap",
  "offer": "Direct promo offer"
};

export const FORMAT_LABELS = {
  image: "Static image",
  carousel: "Carousel deck",
  video: "Short video",
  text: "Search / text"
};

export const PLATFORM_LABELS = {
  meta: "Meta Ads",
  linkedin: "LinkedIn",
  google: "Google Search"
};

export const DEFAULT_CONTEXT = {
  offer: "B2B GTM & AI Workflow Advisory",
  audience: "UK Sales and Marketing leaders",
  proof: "cut campaign setup time by 42% across 14 teams"
};

// Minimum evidence before alignment statistics are reported.
export const MIN_CORRELATION_SWIPES = 8;
export const MIN_CORRELATION_PER_CLASS = 3;
// A trait needs at least this many swipes before it is listed as a pattern or guardrail.
export const MIN_TRAIT_OBSERVATIONS = 2;
// Pseudo-observations at zero weight: shrinks small-n taste scores toward neutral.
const TASTE_PRIOR = 2;
const MAX_REASON_WEIGHT = 1.75;
export const HEADLINE_MAX = 90;

export const CTA_STYLE_SETS = {
  "proof-first": ["Read benchmark", "Inspect rubric", "See live workflow"],
  "soft-explore": ["Explore examples", "See the findings", "View walkthrough"],
  "hard-sell": ["Book strategy review", "Request teardown", "Start pilot"]
};

// Word-boundary matching; commitment verbs take precedence over asset nouns.
const HARD_SELL_CTA_RE =
  /\b(demo|sign[\s-]?up|claim|buy|purchase|order|start|book|request|trial|pilot|subscribe|register|get started|contact sales|apply now)\b/i;
const PROOF_CTA_RE =
  /\b(benchmarks?|checklists?|rubrics?|case[\s-]stud(?:y|ies)|methodology|audits?|workflows?|scorecards?|reports?|templates?)\b/i;

export function classifyCtaStyle(cta) {
  const str = String(cta || "");
  if (HARD_SELL_CTA_RE.test(str)) return "hard-sell";
  if (PROOF_CTA_RE.test(str)) return "proof-first";
  return "soft-explore";
}

export const CTA_STYLE_LABELS = {
  "proof-first": "Proof-first asset CTA",
  "soft-explore": "Soft discovery CTA",
  "hard-sell": "Direct demo / signup CTA"
};

export function getFollowUpQuestion(ad, decision) {
  const hookLabel = HOOK_LABELS[ad.hookType] || ad.hookType;
  const formatLabel = FORMAT_LABELS[ad.format] || ad.format;

  if (decision === "like") {
    return {
      prompt: `What made "${ad.advertiser}" work for you?`,
      options: [
        { id: "hook", label: `${hookLabel} stopped the scroll`, boostAxis: "hookType", delta: 0.75 },
        { id: "proof", label: "Concrete numbers and buyer specificity", boostAxis: "specificity", delta: 0.8 },
        { id: "format", label: `${formatLabel} fits this message`, boostAxis: "format", delta: 0.75 },
        { id: "cta", label: `"${ad.cta}" feels low-friction`, boostAxis: "ctaStyle", delta: 0.75 }
      ]
    };
  }

  return {
    prompt: `Why did you pass on "${ad.advertiser}"?`,
    options: [
      { id: "generic", label: "Reads like generic AI hype", boostAxis: "specificity", delta: -0.8 },
      { id: "weak-hook", label: `${hookLabel} felt weak or gimmicky`, boostAxis: "hookType", delta: -0.75 },
      { id: "wrong-cta", label: `"${ad.cta}" is too pushy or vague`, boostAxis: "ctaStyle", delta: -0.75 },
      { id: "clutter", label: `${formatLabel} misses the buyer context`, boostAxis: "format", delta: -0.75 }
    ]
  };
}

/** Pearson r, or null when n < 3 or either series has zero variance. */
export function pearsonCorrelation(xs, ys) {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX === 0 || denY === 0) return null;
  return Math.max(-1, Math.min(1, num / Math.sqrt(denX * denY)));
}

// Lanczos approximation of ln(Gamma(x)), accurate to ~1e-10 for x > 0.
function logGamma(x) {
  const c = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5
  ];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (const coef of c) ser += coef / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

// Continued fraction for the regularized incomplete beta function (Numerical Recipes betacf).
function betaContinuedFraction(a, b, x) {
  const EPS = 1e-12;
  const TINY = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regularizedIncompleteBeta(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) return (front * betaContinuedFraction(a, b, x)) / a;
  return 1 - (front * betaContinuedFraction(b, a, 1 - x)) / b;
}

/**
 * Two-sided p-value for Student's t with df degrees of freedom:
 * p = I_{df/(df+t^2)}(df/2, 1/2). Uses a Lanczos log-gamma and a continued-fraction
 * incomplete beta (no dependencies); accurate to roughly 1e-8, ample for a 0.05 cutoff.
 */
export function twoSidedTPValue(t, df) {
  if (!Number.isFinite(t)) return 0;
  if (df <= 0) return null;
  return Math.min(1, Math.max(0, regularizedIncompleteBeta(df / 2, 0.5, df / (df + t * t))));
}

/** t statistic and two-sided p-value for a Pearson r computed from n pairs. */
export function correlationSignificance(r, n) {
  if (r === null || n < 3) return { t: null, p: null };
  const df = n - 2;
  const t = Math.abs(r) >= 1 ? Math.sign(r) * Infinity : r * Math.sqrt(df / (1 - r * r));
  return { t, p: twoSidedTPValue(t, df) };
}

const libraryIndexCache = new WeakMap();

function addBaseline(map, key, labelMap, daysActive) {
  let b = map.get(key);
  if (!b) {
    b = { key, label: labelMap[key] || key, marketCount: 0, marketDaysSum: 0 };
    map.set(key, b);
  }
  b.marketCount++;
  b.marketDaysSum += daysActive;
}

function getLibraryIndex(ads) {
  const cached = libraryIndexCache.get(ads);
  if (cached && cached.length === ads.length) return cached;

  const adById = new Map();
  const ctaStyleById = new Map();
  const hookBase = new Map();
  const formatBase = new Map();
  const platformBase = new Map();
  const ctaBase = new Map();
  let totalMarketDays = 0;
  let runningCount = 0;

  for (let i = 0; i < ads.length; i++) {
    const ad = ads[i];
    const ctaStyle = classifyCtaStyle(ad.cta);
    adById.set(ad.id, ad);
    ctaStyleById.set(ad.id, ctaStyle);
    totalMarketDays += ad.daysActive;
    if (ad.active) runningCount++;
    addBaseline(hookBase, ad.hookType, HOOK_LABELS, ad.daysActive);
    addBaseline(formatBase, ad.format, FORMAT_LABELS, ad.daysActive);
    addBaseline(platformBase, ad.platform, PLATFORM_LABELS, ad.daysActive);
    addBaseline(ctaBase, ctaStyle, CTA_STYLE_LABELS, ad.daysActive);
  }

  const index = {
    length: ads.length,
    adById,
    ctaStyleById,
    hookBase,
    formatBase,
    platformBase,
    ctaBase,
    runningCount,
    marketAvgDays: ads.length ? Math.round(totalMarketDays / ads.length) : 0
  };
  libraryIndexCache.set(ads, index);
  return index;
}

function cloneBuckets(baseMap) {
  const map = new Map();
  for (const [k, b] of baseMap) {
    map.set(k, {
      key: b.key,
      label: b.label,
      marketCount: b.marketCount,
      marketDaysSum: b.marketDaysSum,
      likes: 0,
      passes: 0,
      weight: 0
    });
  }
  return map;
}

function finalizeAxis(map) {
  return Array.from(map.values())
    .map((b) => {
      const seen = b.likes + b.passes;
      // Laplace-style shrinkage: TASTE_PRIOR neutral pseudo-swipes keep one like from reading as a strong pattern.
      const normalizedScore =
        seen > 0 ? Math.round((b.weight / ((seen + TASTE_PRIOR) * MAX_REASON_WEIGHT)) * 100) : 0;
      return {
        key: b.key,
        label: b.label,
        marketCount: b.marketCount,
        avgMarketDays: Math.round(b.marketDaysSum / Math.max(1, b.marketCount)),
        likes: b.likes,
        passes: b.passes,
        seen,
        weight: Math.round(b.weight * 100) / 100,
        tasteScore: Math.max(-100, Math.min(100, normalizedScore))
      };
    })
    .sort(
      (a, b) =>
        b.tasteScore - a.tasteScore ||
        b.avgMarketDays - a.avgMarketDays ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    );
}

function formatP(p) {
  if (p === null) return "p n/a";
  return p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`;
}

function describeAlignment({ n, likedCount, passedCount, r, p }) {
  if (n > 0 && (likedCount === 0 || passedCount === 0)) {
    return { status: "no-variance", label: "Needs both approvals and passes" };
  }
  if (n < MIN_CORRELATION_SWIPES || likedCount < MIN_CORRELATION_PER_CLASS || passedCount < MIN_CORRELATION_PER_CLASS) {
    return {
      status: "insufficient",
      label: `Calibrating: r needs ${MIN_CORRELATION_SWIPES}+ swipes with ${MIN_CORRELATION_PER_CLASS}+ approvals and ${MIN_CORRELATION_PER_CLASS}+ passes`
    };
  }
  if (r === null) return { status: "no-variance", label: "No variation in days active among swiped ads" };
  if (p === null || p >= 0.05) {
    return { status: "not-significant", label: `Not significant (${formatP(p)}, n = ${n})` };
  }
  return {
    status: "significant",
    label:
      r > 0
        ? `Significant: approvals skew to longer-running ads (${formatP(p)}, n = ${n})`
        : `Significant: approvals skew to shorter-running ads (${formatP(p)}, n = ${n})`
  };
}

export function computeTasteProfile(ads, swipes) {
  const index = getLibraryIndex(ads);
  const { adById, ctaStyleById, marketAvgDays } = index;
  const hookBuckets = cloneBuckets(index.hookBase);
  const formatBuckets = cloneBuckets(index.formatBase);
  const platformBuckets = cloneBuckets(index.platformBase);
  const ctaBuckets = cloneBuckets(index.ctaBase);

  const likedDays = [];
  const passedDays = [];
  const xs = [];
  const ys = [];
  let specificityBias = 0;

  for (const swipe of swipes) {
    const ad = adById.get(swipe.adId);
    if (!ad) continue;

    const dir = swipe.decision === "like" ? 1 : -1;
    xs.push(dir);
    ys.push(ad.daysActive);
    if (dir === 1) likedDays.push(ad.daysActive);
    else passedDays.push(ad.daysActive);

    const h = hookBuckets.get(ad.hookType);
    const f = formatBuckets.get(ad.format);
    const p = platformBuckets.get(ad.platform);
    const c = ctaBuckets.get(ctaStyleById.get(ad.id));

    for (const bucket of [h, f, p, c]) {
      if (!bucket) continue;
      if (dir === 1) bucket.likes++;
      else bucket.passes++;
      bucket.weight += dir;
    }

    if (swipe.reason) {
      const q = getFollowUpQuestion(ad, swipe.decision);
      const chosen = q.options.find((opt) => opt.id === swipe.reason);
      if (chosen) {
        if (chosen.boostAxis === "hookType" && h) h.weight += chosen.delta;
        if (chosen.boostAxis === "format" && f) f.weight += chosen.delta;
        if (chosen.boostAxis === "ctaStyle" && c) c.weight += chosen.delta;
        if (chosen.boostAxis === "specificity") specificityBias += chosen.delta;
      }
    }
  }

  const hooks = finalizeAxis(hookBuckets);
  const formats = finalizeAxis(formatBuckets);
  const platforms = finalizeAxis(platformBuckets);
  const ctaStyles = finalizeAxis(ctaBuckets);

  const avgLikedDays = likedDays.length
    ? Math.round(likedDays.reduce((s, d) => s + d, 0) / likedDays.length)
    : null;
  const avgPassedDays = passedDays.length
    ? Math.round(passedDays.reduce((s, d) => s + d, 0) / passedDays.length)
    : null;
  const longevityGapDays =
    avgLikedDays !== null && avgPassedDays !== null ? avgLikedDays - avgPassedDays : null;

  const n = xs.length;
  const enoughForR =
    n >= MIN_CORRELATION_SWIPES &&
    likedDays.length >= MIN_CORRELATION_PER_CLASS &&
    passedDays.length >= MIN_CORRELATION_PER_CLASS;
  const rawR = enoughForR ? pearsonCorrelation(xs, ys) : null;
  const { t, p } = correlationSignificance(rawR, n);
  const alignment = describeAlignment({
    n,
    likedCount: likedDays.length,
    passedCount: passedDays.length,
    r: rawR,
    p
  });

  const allScored = [
    ...hooks.map((x) => ({ ...x, axis: "hook" })),
    ...formats.map((x) => ({ ...x, axis: "format" })),
    ...ctaStyles.map((x) => ({ ...x, axis: "cta" }))
  ].filter((x) => x.seen >= MIN_TRAIT_OBSERVATIONS);

  const topTraits = [...allScored]
    .filter((x) => x.tasteScore > 0)
    .sort((a, b) => b.tasteScore - a.tasteScore || b.avgMarketDays - a.avgMarketDays)
    .slice(0, 4);

  const avoidTraits = [...allScored]
    .filter((x) => x.tasteScore < 0)
    .sort((a, b) => a.tasteScore - b.tasteScore || a.avgMarketDays - b.avgMarketDays)
    .slice(0, 4);

  const blindSpots = hooks
    .filter(
      (h) =>
        h.seen >= MIN_TRAIT_OBSERVATIONS &&
        ((h.avgMarketDays >= marketAvgDays && h.tasteScore < -20) ||
          (h.avgMarketDays < marketAvgDays * 0.5 && h.tasteScore > 20))
    )
    .map((h) =>
      h.tasteScore < 0
        ? `You passed on ${h.label}, yet library ads with this hook ran ${h.avgMarketDays}d on average.`
        : `You liked ${h.label}, though library ads with this hook ran only ${h.avgMarketDays}d on average.`
    );

  return {
    totalAds: ads.length,
    runningAdsCount: index.runningCount,
    swipedCount: n,
    likedCount: likedDays.length,
    passedCount: passedDays.length,
    avgLikedDays,
    avgPassedDays,
    longevityGapDays,
    marketAvgDays,
    longevityCorrelation: rawR === null ? null : Math.round(rawR * 100) / 100,
    correlationT: t === null || !Number.isFinite(t) ? t : Math.round(t * 100) / 100,
    correlationPValue: p,
    alignmentStatus: alignment.status,
    alignmentLabel: alignment.label,
    specificityBias: Math.round(specificityBias * 100) / 100,
    hooks,
    formats,
    platforms,
    ctaStyles,
    topTraits,
    avoidTraits,
    blindSpots
  };
}

function cleanField(value, fallback) {
  const str = String(value ?? "").replace(/\s+/g, " ").trim();
  return str || fallback;
}

/** Trim and collapse whitespace; whitespace-only fields fall back to DEFAULT_CONTEXT. */
export function cleanContext(rawContext = {}) {
  const ctx = rawContext || {};
  return {
    offer: cleanField(ctx.offer, DEFAULT_CONTEXT.offer),
    audience: cleanField(ctx.audience, DEFAULT_CONTEXT.audience),
    // A trailing full stop would double up inside "Result: {proof}."
    proof: cleanField(ctx.proof, DEFAULT_CONTEXT.proof).replace(/[.!;,\s]+$/, "") || DEFAULT_CONTEXT.proof
  };
}

const SPECIFIC_HOOKS = ["data-stat", "social-proof"];

function pickTopHooks(profile) {
  const hookOrder = (list) => {
    if (profile.specificityBias <= 0) return list;
    return [...list].sort(
      (a, b) => Number(SPECIFIC_HOOKS.includes(b.key)) - Number(SPECIFIC_HOOKS.includes(a.key))
    );
  };

  // Grounded hooks: ones you actually approved more than you passed.
  const approved = hookOrder(profile.hooks.filter((h) => h.seen > 0 && h.tasteScore > 0));
  if (!approved.length) return [];

  const picked = approved.slice(0, 3).map((h) => ({ ...h, grounding: "approved" }));
  // Fill with hooks you have not rated yet; never with anything scored negative or neutral-after-rating.
  const unseen = hookOrder(
    profile.hooks.filter((h) => h.seen === 0).sort((a, b) => b.avgMarketDays - a.avgMarketDays)
  );
  for (const h of unseen) {
    if (picked.length >= 3) break;
    picked.push({ ...h, grounding: "exploratory" });
  }
  return picked;
}

function pickPreferredFormat(profile, idx) {
  const approved = profile.formats.filter((f) => f.tasteScore > 0);
  const neutral = profile.formats.filter((f) => f.tasteScore === 0);
  const pool = approved.length ? approved : neutral.length ? neutral : profile.formats;
  return pool[idx % pool.length]?.key || "image";
}

function pickPreferredCta(profile, idx) {
  const liked = profile.ctaStyles.find((c) => c.seen > 0 && c.tasteScore > 0)?.key;
  const notRejected = ["proof-first", "soft-explore", "hard-sell"].find(
    (key) => (profile.ctaStyles.find((c) => c.key === key)?.tasteScore ?? 0) >= 0
  );
  const topStyle = liked || notRejected || "proof-first";
  const choices = CTA_STYLE_SETS[topStyle];
  return choices[idx % choices.length];
}

// Templates use only user-supplied claims. `proof` appears only as a standalone result
// clause or after a colon, never after "to"; nothing is conjugated against `audience`.
// tone: "proof" leads with the proof point, "neutral" mentions it, "bold" is punchier phrasing.
function buildTemplates({ offer, audience, proof }) {
  const Proof = proof.charAt(0).toUpperCase() + proof.slice(1);
  return {
    contrarian: [
      { tone: "proof", headline: `${Proof}, without the default playbook`, primaryText: `${offer} takes a different route, built for ${audience}.` },
      { tone: "proof", headline: `Not the usual playbook. Result: ${proof}`, primaryText: `${offer}, built for ${audience}.` },
      { tone: "neutral", headline: `Rethink the default playbook with ${offer}`, primaryText: `A different approach, built for ${audience}. Proof point: ${proof}.` },
      { tone: "bold", headline: `Skip the default playbook, ${audience}`, primaryText: `${offer} takes a different route. Result: ${proof}.` }
    ],
    "data-stat": [
      { tone: "proof", headline: `The numbers: ${proof}`, primaryText: `${offer}, built for ${audience}. Inspect the method before you commit.` },
      { tone: "proof", headline: `Benchmark for ${audience}: ${proof}`, primaryText: `${offer}, with the numbers up front.` },
      { tone: "neutral", headline: `The numbers behind ${offer}`, primaryText: `Built for ${audience}. Result: ${proof}.` },
      { tone: "bold", headline: `Numbers first: ${offer} for ${audience}`, primaryText: `No adjectives, just the result: ${proof}.` }
    ],
    "pain-point": [
      { tone: "proof", headline: `For ${audience}: ${proof}`, primaryText: `${offer} targets the work that slows teams down.` },
      { tone: "proof", headline: `Fix the bottleneck. Result: ${proof}`, primaryText: `${offer}, built for ${audience}.` },
      { tone: "neutral", headline: `A practical fix for ${audience}`, primaryText: `${offer} targets the work that slows teams down. Proof point: ${proof}.` },
      { tone: "bold", headline: `Enough busywork, ${audience}`, primaryText: `${offer} targets the work that slows teams down. Result: ${proof}.` }
    ],
    "social-proof": [
      { tone: "proof", headline: `Case study: ${proof}`, primaryText: `How ${offer} was applied for ${audience}, step by step.` },
      { tone: "proof", headline: `Before and after: ${proof}`, primaryText: `${offer}: a case study for ${audience}.` },
      { tone: "neutral", headline: `${offer}: a case study for ${audience}`, primaryText: `See the before and after. Result: ${proof}.` },
      { tone: "bold", headline: `See what changed with ${offer}`, primaryText: `A case study for ${audience}. Result: ${proof}.` }
    ],
    curiosity: [
      { tone: "proof", headline: `The story behind "${proof}"`, primaryText: `${offer} for ${audience}, explained step by step.` },
      { tone: "proof", headline: `What sits behind "${proof}"?`, primaryText: `${offer}, built for ${audience}. See how it works.` },
      { tone: "neutral", headline: `Inside ${offer}: what's different?`, primaryText: `Built for ${audience}. Proof point: ${proof}.` },
      { tone: "bold", headline: `What changes with ${offer}?`, primaryText: `A closer look for ${audience}. Result: ${proof}.` }
    ],
    offer: [
      { tone: "proof", headline: `${offer}: ${proof}`, primaryText: `Built for ${audience}. See if it fits your team.` },
      { tone: "proof", headline: `Proof first: ${proof}`, primaryText: `${offer}, built for ${audience}. See if it fits your team.` },
      { tone: "neutral", headline: `${offer} for ${audience}`, primaryText: `Result: ${proof}. See if it fits your team.` },
      { tone: "bold", headline: `Ready for ${offer}?`, primaryText: `Built for ${audience}. Result: ${proof}.` }
    ]
  };
}

function templatePoolFor(options, specificityBias) {
  if (specificityBias > 0) return options.filter((t) => t.tone === "proof");
  if (specificityBias < 0) return options.filter((t) => t.tone !== "bold");
  return options;
}

function capHeadline(headline) {
  if (headline.length <= HEADLINE_MAX) return { headline, warning: null };
  const cut = headline.slice(0, HEADLINE_MAX - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const trimmed = `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).replace(/[\s,:;.-]+$/, "")}…`;
  return {
    headline: trimmed,
    warning: `Headline ran to ${headline.length} characters and was cut to ${HEADLINE_MAX}. Shorten the offer, audience or proof point.`
  };
}

export function generateAdVariants(profile, rawContext = {}, seedOffset = 0) {
  const context = cleanContext(rawContext);
  const chosenHooks = pickTopHooks(profile);
  if (!chosenHooks.length) return [];

  const templates = buildTemplates(context);
  const specificityMode =
    profile.specificityBias > 0 ? "specific" : profile.specificityBias < 0 ? "plain" : "balanced";

  return chosenHooks.map((hookSpec, idx) => {
    const pool = templatePoolFor(templates[hookSpec.key] || templates["data-stat"], profile.specificityBias);
    const tpl = pool[(seedOffset + idx) % pool.length];
    const format = pickPreferredFormat(profile, idx + seedOffset);
    const cta = pickPreferredCta(profile, idx + seedOffset);
    const { headline, warning } = capHeadline(tpl.headline);
    const grounding =
      hookSpec.grounding === "approved"
        ? `Grounded in ${hookSpec.label}: you approved ${hookSpec.likes}, passed ${hookSpec.passes} (taste +${hookSpec.tasteScore}).`
        : `Exploratory: you have not rated ${hookSpec.label} yet.`;
    const specificityNote =
      specificityMode === "specific"
        ? " Proof point leads (you favour concrete numbers)."
        : specificityMode === "plain"
          ? " Plain phrasing (you rejected hype)."
          : "";
    return {
      variantNumber: idx + 1,
      hookType: hookSpec.key,
      hookLabel: hookSpec.label,
      grounding: hookSpec.grounding,
      tone: tpl.tone,
      specificityMode,
      format,
      formatLabel: FORMAT_LABELS[format] || format,
      cta,
      headline,
      primaryText: tpl.primaryText,
      warnings: warning ? [warning] : [],
      rationale: `${grounding} Library ads with this hook ran ${hookSpec.avgMarketDays}d on average (longevity, a weak proxy for performance).${specificityNote}`
    };
  });
}

/** Flatten text for a Markdown list item (no line breaks). */
function mdInline(text) {
  return String(text ?? "").replace(/\r?\n|\r/g, " ").trim();
}

/** Escape text for a Markdown table cell: no line breaks, literal pipes. */
export function mdTableCell(text) {
  return mdInline(text).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

export function describeLongevity(profile) {
  const gap =
    profile.longevityGapDays === null
      ? "approved vs. passed gap needs at least one approval and one pass"
      : `approved ads ran ${profile.avgLikedDays}d vs. passed ${profile.avgPassedDays}d on average (gap ${profile.longevityGapDays > 0 ? "+" : ""}${profile.longevityGapDays}d, n = ${profile.likedCount} approved / ${profile.passedCount} passed)`;
  const r =
    profile.longevityCorrelation === null
      ? profile.alignmentLabel
      : `r = ${profile.longevityCorrelation}, t = ${profile.correlationT}, ${profile.alignmentLabel}`;
  return `${gap}; ${r}`;
}

export function longevityCaveat(profile) {
  return `${profile.runningAdsCount} of ${profile.totalAds} library ads are still running, so their days active is a lower bound. Longevity is a weak proxy for performance.`;
}

export function generateCreativeBrief(profile, rawContext = {}, options = {}) {
  const { offer, audience, proof } = cleanContext(rawContext);
  const dateStr = options.generatedAt || new Date().toISOString().slice(0, 10);
  const variants = options.variants || generateAdVariants(profile, rawContext, 0);

  const lines = [];
  lines.push(`# PPC Creative Brief: ${mdInline(offer)}`);
  lines.push("");
  lines.push(`- **Generated:** ${dateStr}`);
  lines.push(`- **Target audience:** ${mdInline(audience)}`);
  lines.push(`- **Core proof point:** ${mdInline(proof)}`);
  lines.push(`- **Swipes calibrated:** ${profile.swipedCount} of ${profile.totalAds} library ads (${profile.likedCount} approved, ${profile.passedCount} passed)`);
  lines.push(`- **Longevity calibration:** ${describeLongevity(profile)}`);
  lines.push(`- **Caveat:** ${longevityCaveat(profile)}`);
  lines.push("");
  lines.push("## Approved patterns to keep");
  lines.push("");
  if (profile.topTraits.length) {
    for (const t of profile.topTraits) {
      lines.push(`- **${mdInline(t.label)}** (${t.axis}): taste score +${t.tasteScore} over ${t.seen} swipes, library average ${t.avgMarketDays} days live`);
    }
  } else {
    lines.push(`- Swipe more ads: a trait needs ${MIN_TRAIT_OBSERVATIONS}+ swipes and a positive score.`);
  }
  lines.push("");
  lines.push("## Guardrails to avoid");
  lines.push("");
  if (profile.avoidTraits.length) {
    for (const t of profile.avoidTraits) {
      lines.push(`- **${mdInline(t.label)}** (${t.axis}): taste score ${t.tasteScore} over ${t.seen} swipes, library average ${t.avgMarketDays} days live`);
    }
  } else {
    lines.push("- No rejected traits recorded yet.");
  }

  if (profile.blindSpots.length) {
    lines.push("");
    lines.push("## Market longevity tension checks");
    lines.push("");
    for (const b of profile.blindSpots) {
      lines.push(`- ${mdInline(b)}`);
    }
  }

  lines.push("");
  lines.push("## Hook performance matrix (Taste vs. Market longevity)");
  lines.push("");
  lines.push("| Hook type | Taste score | Likes / Passes | Market avg days live |");
  lines.push("| --- | ---: | ---: | ---: |");
  for (const h of profile.hooks) {
    const sign = h.tasteScore > 0 ? "+" : "";
    lines.push(`| ${mdTableCell(h.label)} | ${sign}${h.tasteScore} | ${h.likes} / ${h.passes} | ${h.avgMarketDays}d |`);
  }

  lines.push("");
  lines.push("## Constrained ad copy variants");
  lines.push("");
  if (!variants.length) {
    lines.push("- Approve at least one ad to generate variants.");
    lines.push("");
  }
  for (const v of variants) {
    lines.push(`### Variant ${v.variantNumber}: ${mdInline(v.hookLabel)} (${mdInline(v.formatLabel)})`);
    lines.push(`- **Headline:** ${mdInline(v.headline)}`);
    lines.push(`- **Primary text:** ${mdInline(v.primaryText)}`);
    lines.push(`- **CTA:** ${mdInline(v.cta)}`);
    lines.push(`- **Constraint note:** ${mdInline(v.rationale)}`);
    for (const w of v.warnings || []) lines.push(`- **Warning:** ${mdInline(w)}`);
    lines.push("");
  }

  return lines.join("\n");
}

export function benchmarkTasteModel(adCount = 500) {
  const hooks = Object.keys(HOOK_LABELS);
  const formats = Object.keys(FORMAT_LABELS);
  const platforms = Object.keys(PLATFORM_LABELS);
  const ctas = ["Read benchmark", "See live workflow", "Book a demo", "Sign up now"];

  const syntheticAds = new Array(adCount);
  for (let i = 0; i < adCount; i++) {
    const hookType = hooks[i % hooks.length];
    syntheticAds[i] = {
      id: `bench-ad-${i + 1}`,
      advertiser: `Advertiser ${(i % 25) + 1}`,
      platform: platforms[i % platforms.length],
      sector: "B2B GTM",
      headline: `Synthetic benchmark headline ${i + 1}`,
      primaryText: `Synthetic ad copy body for benchmark item ${i + 1}.`,
      cta: ctas[i % ctas.length],
      format: formats[i % formats.length],
      hookType,
      daysActive: hookType === "contrarian" || hookType === "data-stat" ? 85 + (i % 30) : 10 + (i % 20),
      active: i % 3 !== 0,
      startedAt: "2026-09-01",
      libraryUrl: null
    };
  }

  const swipes = [];
  let maxSwipeMs = 0;
  let totalMs = 0;
  const swipeCount = 50;

  for (let i = 0; i < swipeCount; i++) {
    const ad = syntheticAds[i];
    const decision = ad.daysActive >= 60 ? "like" : "pass";
    swipes.push({
      adId: ad.id,
      decision,
      reason: decision === "like" ? "hook" : "generic"
    });
    const t0 = performance.now();
    computeTasteProfile(syntheticAds, swipes);
    const dt = performance.now() - t0;
    totalMs += dt;
    if (dt > maxSwipeMs) maxSwipeMs = dt;
  }

  return {
    adCount,
    swipeCount,
    avgSwipeMs: Math.round((totalMs / swipeCount) * 1000) / 1000,
    maxSwipeMs: Math.round(maxSwipeMs * 1000) / 1000
  };
}
