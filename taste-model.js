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

const PROOF_CTA_RE = /benchmark|checklist|rubric|case study|findings|methodology|audit|workflow/i;
const HARD_SELL_CTA_RE = /demo|sign up|claim|buy|start/i;

export function classifyCtaStyle(cta) {
  const str = String(cta || "");
  if (PROOF_CTA_RE.test(str)) return "proof-first";
  if (HARD_SELL_CTA_RE.test(str)) return "hard-sell";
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

function pearsonCorrelation(xs, ys) {
  const n = xs.length;
  if (n < 3) return null;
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
  if (denX === 0 || denY === 0) return 0;
  return Math.round((num / Math.sqrt(denX * denY)) * 100) / 100;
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

  for (let i = 0; i < ads.length; i++) {
    const ad = ads[i];
    const ctaStyle = classifyCtaStyle(ad.cta);
    adById.set(ad.id, ad);
    ctaStyleById.set(ad.id, ctaStyle);
    totalMarketDays += ad.daysActive;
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
      const normalizedScore = seen > 0 ? Math.round((b.weight / (seen * 1.75)) * 100) : 0;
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

  const longevityCorrelation = pearsonCorrelation(xs, ys);
  let alignmentLabel = "Calibrating (swipe at least 3 ads)";
  if (longevityCorrelation !== null) {
    if (longevityCorrelation >= 0.45) alignmentLabel = "Strong market-longevity alignment";
    else if (longevityCorrelation >= 0.15) alignmentLabel = "Moderately aligned with durable winners";
    else if (longevityCorrelation > -0.2) alignmentLabel = "Independent editorial taste";
    else alignmentLabel = "Contrarian against long-running ads";
  }

  const allScored = [
    ...hooks.map((x) => ({ ...x, axis: "hook" })),
    ...formats.map((x) => ({ ...x, axis: "format" })),
    ...ctaStyles.map((x) => ({ ...x, axis: "cta" }))
  ].filter((x) => x.seen > 0);

  const topTraits = [...allScored]
    .filter((x) => x.tasteScore > 0)
    .sort((a, b) => b.tasteScore - a.tasteScore || b.avgMarketDays - a.avgMarketDays)
    .slice(0, 4);

  const avoidTraits = [...allScored]
    .filter((x) => x.tasteScore < 0)
    .sort((a, b) => a.tasteScore - b.tasteScore || a.avgMarketDays - b.avgMarketDays)
    .slice(0, 4);

  const blindSpots = hooks
    .filter((h) => h.seen > 0 && ((h.avgMarketDays >= marketAvgDays && h.tasteScore < -20) || (h.avgMarketDays < marketAvgDays * 0.5 && h.tasteScore > 20)))
    .map((h) =>
      h.tasteScore < 0
        ? `You passed on ${h.label}, yet ads with this hook stay live ${h.avgMarketDays}d on average.`
        : `You liked ${h.label}, though library ads with this hook average only ${h.avgMarketDays}d live.`
    );

  return {
    totalAds: ads.length,
    swipedCount: xs.length,
    likedCount: likedDays.length,
    passedCount: passedDays.length,
    avgLikedDays,
    avgPassedDays,
    marketAvgDays,
    longevityCorrelation,
    alignmentLabel,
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

const DEFAULT_CONTEXT = {
  offer: "B2B GTM & AI Workflow Advisory",
  audience: "UK Sales and Marketing leaders",
  proof: "cut campaign setup time by 42% across 14 teams"
};

function pickTopHooks(profile) {
  const approved = profile.hooks.filter((h) => h.seen > 0 && h.tasteScore >= 0);
  if (approved.length >= 3) return approved.slice(0, 3);
  const byLongevity = [...profile.hooks]
    .filter((h) => h.tasteScore >= 0)
    .sort((a, b) => b.avgMarketDays - a.avgMarketDays);
  const merged = [...approved];
  for (const item of byLongevity) {
    if (!merged.some((m) => m.key === item.key)) merged.push(item);
    if (merged.length === 3) break;
  }
  while (merged.length < 3 && profile.hooks[merged.length]) {
    merged.push(profile.hooks[merged.length]);
  }
  return merged;
}

function pickPreferredFormat(profile, idx) {
  const approved = profile.formats.filter((f) => f.tasteScore >= 0);
  const pool = approved.length ? approved : profile.formats;
  return pool[idx % pool.length]?.key || "image";
}

function pickPreferredCta(profile, idx) {
  const topStyle = profile.ctaStyles.find((c) => c.seen > 0 && c.tasteScore >= 0)?.key || "proof-first";
  const ctaSets = {
    "proof-first": ["Read benchmark", "Inspect rubric", "See live workflow"],
    "soft-explore": ["Explore examples", "See the findings", "View walkthrough"],
    "hard-sell": ["Book strategy review", "Request teardown", "Start pilot"]
  };
  const choices = ctaSets[topStyle] || ctaSets["proof-first"];
  return choices[idx % choices.length];
}

export function generateAdVariants(profile, rawContext = {}, seedOffset = 0) {
  const offer = (rawContext.offer || DEFAULT_CONTEXT.offer).trim();
  const audience = (rawContext.audience || DEFAULT_CONTEXT.audience).trim();
  const proof = (rawContext.proof || DEFAULT_CONTEXT.proof).trim();

  const chosenHooks = pickTopHooks(profile);

  const templates = {
    contrarian: [
      {
        headline: `Your ${audience} do not need more AI copy. They need sharper evals.`,
        primaryText: `Teams using ${offer} ${proof} by replacing generic prompt templates with taste rubrics and live benchmarks.`
      },
      {
        headline: `Stop automating broken playbooks for ${audience}`,
        primaryText: `${offer} focuses on the upstream systems that actually move pipeline, proven to ${proof}.`
      }
    ],
    "data-stat": [
      {
        headline: `How ${audience} ${proof}`,
        primaryText: `We measured what separates durable commercial workflows from short-lived campaigns. See the exact breakdown behind ${offer}.`
      },
      {
        headline: `Measured benchmark for ${audience}: ${proof}`,
        primaryText: `Inside ${offer}: transparent metrics, zero hype, and repeatable templates your team can inspect before buying.`
      }
    ],
    "pain-point": [
      {
        headline: `Still losing hours every week to manual reporting and generic outreach?`,
        primaryText: `${offer} helps ${audience} strip out low-leverage busywork and ${proof} without adding bloated tools.`
      },
      {
        headline: `Why ${audience} burn budget on campaigns that fatigue in 14 days`,
        primaryText: `Replace guesswork with ${offer}. Built to ${proof} using real market evidence.`
      }
    ],
    "social-proof": [
      {
        headline: `Inside the workflow ${audience} use to ${proof}`,
        primaryText: `See the step-by-step teardown of ${offer} and the exact guardrails commercial leaders keep after rollout.`
      },
      {
        headline: `How peer ${audience} rebuilt GTM execution with ${offer}`,
        primaryText: `Real before-and-after results showing how teams ${proof} in under one quarter.`
      }
    ],
    curiosity: [
      {
        headline: `What happens when ${audience} calibrate taste against market longevity?`,
        primaryText: `See the surprising pattern we found building ${offer}, and how teams ${proof}.`
      },
      {
        headline: `Why half the ads ${audience} like die within two weeks`,
        primaryText: `Explore the live data behind ${offer} and see how top teams ${proof}.`
      }
    ],
    offer: [
      {
        headline: `Start a focused pilot of ${offer} for ${audience}`,
        primaryText: `Bring one live campaign or workflow. We map the bottlenecks and apply the framework used to ${proof}.`
      },
      {
        headline: `Get a fixed-scope teardown from ${offer}`,
        primaryText: `Built for ${audience} ready to ${proof} without a six-month retainer.`
      }
    ]
  };

  return chosenHooks.map((hookSpec, idx) => {
    const options = templates[hookSpec.key] || templates["data-stat"];
    const tpl = options[(seedOffset + idx) % options.length];
    const format = pickPreferredFormat(profile, idx + seedOffset);
    const cta = pickPreferredCta(profile, idx + seedOffset);
    return {
      variantNumber: idx + 1,
      hookType: hookSpec.key,
      hookLabel: hookSpec.label,
      format,
      formatLabel: FORMAT_LABELS[format] || format,
      cta,
      headline: tpl.headline,
      primaryText: tpl.primaryText,
      rationale: `Grounded in ${hookSpec.label} (your taste ${hookSpec.tasteScore >= 0 ? "+" : ""}${hookSpec.tasteScore}, market longevity ${hookSpec.avgMarketDays}d avg).`
    };
  });
}

export function generateCreativeBrief(profile, rawContext = {}, options = {}) {
  const offer = (rawContext.offer || DEFAULT_CONTEXT.offer).trim();
  const audience = (rawContext.audience || DEFAULT_CONTEXT.audience).trim();
  const proof = (rawContext.proof || DEFAULT_CONTEXT.proof).trim();
  const dateStr = options.generatedAt || new Date().toISOString().slice(0, 10);
  const variants = options.variants || generateAdVariants(profile, rawContext, 0);

  const lines = [];
  lines.push(`# PPC Creative Brief: ${offer}`);
  lines.push("");
  lines.push(`- **Generated:** ${dateStr}`);
  lines.push(`- **Target audience:** ${audience}`);
  lines.push(`- **Core proof point:** ${proof}`);
  lines.push(`- **Swipes calibrated:** ${profile.swipedCount} of ${profile.totalAds} public library ads (${profile.likedCount} approved, ${profile.passedCount} passed)`);
  lines.push(
    `- **Longevity calibration:** Approved ads average ${profile.avgLikedDays ?? "N/A"} days live vs. passed ads at ${profile.avgPassedDays ?? "N/A"} days (correlation r = ${profile.longevityCorrelation ?? "N/A"}, ${profile.alignmentLabel})`
  );
  lines.push("");
  lines.push("## Approved patterns to keep");
  lines.push("");
  if (profile.topTraits.length) {
    for (const t of profile.topTraits) {
      lines.push(`- **${t.label}** (${t.axis}): taste score +${t.tasteScore}, market average ${t.avgMarketDays} days live`);
    }
  } else {
    lines.push("- Swipe more ads to lock top approved traits.");
  }
  lines.push("");
  lines.push("## Guardrails to avoid");
  lines.push("");
  if (profile.avoidTraits.length) {
    for (const t of profile.avoidTraits) {
      lines.push(`- **${t.label}** (${t.axis}): taste score ${t.tasteScore}, market average ${t.avgMarketDays} days live`);
    }
  } else {
    lines.push("- No rejected traits recorded yet.");
  }

  if (profile.blindSpots.length) {
    lines.push("");
    lines.push("## Market longevity tension checks");
    lines.push("");
    for (const b of profile.blindSpots) {
      lines.push(`- ${b}`);
    }
  }

  lines.push("");
  lines.push("## Hook performance matrix (Taste vs. Market longevity)");
  lines.push("");
  lines.push("| Hook type | Taste score | Likes / Passes | Market avg days live |");
  lines.push("| --- | ---: | ---: | ---: |");
  for (const h of profile.hooks) {
    const sign = h.tasteScore > 0 ? "+" : "";
    lines.push(`| ${h.label} | ${sign}${h.tasteScore} | ${h.likes} / ${h.passes} | ${h.avgMarketDays}d |`);
  }

  lines.push("");
  lines.push("## Constrained ad copy variants");
  lines.push("");
  for (const v of variants) {
    lines.push(`### Variant ${v.variantNumber}: ${v.hookLabel} (${v.formatLabel})`);
    lines.push(`- **Headline:** ${v.headline}`);
    lines.push(`- **Primary text:** ${v.primaryText}`);
    lines.push(`- **CTA:** ${v.cta}`);
    lines.push(`- **Constraint note:** ${v.rationale}`);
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
