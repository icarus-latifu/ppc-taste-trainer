import {
  DEFAULT_CONTEXT,
  HOOK_LABELS,
  FORMAT_LABELS,
  PLATFORM_LABELS,
  getFollowUpQuestion,
  computeTasteProfile,
  generateAdVariants,
  generateCreativeBrief,
  longevityCaveat
} from "./taste-model.js";
import { formatImportSummary, importAdCsvText } from "./scripts/import-ad-library-csv.mjs";
import { isSafeHttpUrl } from "./scripts/validate-schema.mjs";
import {
  LEGACY_STORAGE_KEYS,
  STORAGE_KEY,
  buildPersistedState,
  filterSwipesForAds,
  newDeckSeed,
  sanitizeSavedState,
  seededShuffle
} from "./state-store.js";

const DEMO_SOURCE_LABEL = "Demo library";
const SWIPE_ANIMATION_MS = 170;

const els = {
  datasetPill: document.getElementById("dataset-pill"),
  statusToast: document.getElementById("status-toast"),
  csvInput: document.getElementById("csv-import-input"),
  exportBtn: document.getElementById("export-brief-btn"),
  exportBottomBtn: document.getElementById("export-brief-bottom-btn"),
  resetBtn: document.getElementById("reset-session-btn"),
  deckCounter: document.getElementById("deck-counter"),
  deckProgressFill: document.getElementById("deck-progress-fill"),
  adStage: document.getElementById("ad-stage"),
  passBtn: document.getElementById("pass-btn"),
  undoBtn: document.getElementById("undo-btn"),
  approveBtn: document.getElementById("approve-btn"),
  followupBox: document.getElementById("followup-box"),
  followupContext: document.getElementById("followup-context"),
  followupPrompt: document.getElementById("followup-prompt"),
  followupOptions: document.getElementById("followup-options"),
  alignmentMeta: document.getElementById("alignment-meta"),
  kpiSwiped: document.getElementById("kpi-swiped"),
  kpiSplit: document.getElementById("kpi-split"),
  kpiCorr: document.getElementById("kpi-corr"),
  kpiAlignmentLabel: document.getElementById("kpi-alignment-label"),
  kpiLikedDays: document.getElementById("kpi-liked-days"),
  kpiMarketDays: document.getElementById("kpi-market-days"),
  kpiPassedDays: document.getElementById("kpi-passed-days"),
  kpiRunning: document.getElementById("kpi-running"),
  longevityCaveat: document.getElementById("longevity-caveat"),
  hookChart: document.getElementById("hook-chart"),
  topTraitsList: document.getElementById("top-traits-list"),
  avoidTraitsList: document.getElementById("avoid-traits-list"),
  blindspotBox: document.getElementById("blindspot-box"),
  blindspotList: document.getElementById("blindspot-list"),
  offerInput: document.getElementById("offer-input"),
  audienceInput: document.getElementById("audience-input"),
  proofInput: document.getElementById("proof-input"),
  regenerateBtn: document.getElementById("regenerate-btn"),
  constraintBar: document.getElementById("constraint-bar"),
  variantsGrid: document.getElementById("variants-grid")
};

let state = freshState();
let adSchema = null;
let deckOrder = [];
let swipeInFlight = false;
let storageWarned = false;
let toastTimer = null;

function freshState() {
  return {
    ads: [],
    sourceLabel: DEMO_SOURCE_LABEL,
    isDemo: true,
    swipes: [],
    context: { ...DEFAULT_CONTEXT },
    seedOffset: 0,
    deckSeed: newDeckSeed(),
    lastBriefMarkdown: ""
  };
}

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  els.statusToast.textContent = message;
  els.statusToast.classList.toggle("is-error", isError);
  els.statusToast.hidden = false;
  toastTimer = setTimeout(() => {
    els.statusToast.hidden = true;
  }, message.length > 90 ? 9000 : 4500);
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function initialsFor(name) {
  const parts = String(name || "AD").trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((p) => p[0] || "")
    .join("")
    .toUpperCase();
}

/** Persist the session. Returns false (and warns once) when storage is full or blocked. */
function saveState() {
  try {
    const payload = buildPersistedState({
      customAds: state.isDemo ? null : state.ads,
      sourceLabel: state.sourceLabel,
      swipes: state.swipes,
      context: state.context,
      seedOffset: state.seedOffset,
      deckSeed: state.deckSeed
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    storageWarned = false;
    return true;
  } catch {
    if (!storageWarned) {
      storageWarned = true;
      showToast("Browser storage is full or blocked: this session will not survive a reload.", true);
    }
    return false;
  }
}

function clearStoredState() {
  for (const key of [STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage unavailable; nothing to clear.
    }
  }
}

function readStoredState() {
  try {
    for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key);
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { present: true, value: JSON.parse(raw) } : { present: false, value: null };
  } catch {
    return { present: true, value: null };
  }
}

function rebuildDeckOrder() {
  deckOrder = seededShuffle(
    state.ads.map((a) => a.id),
    state.deckSeed
  );
}

function adById(id) {
  return state.ads.find((a) => a.id === id) || null;
}

function getNextUnswipedAd() {
  const seen = new Set(state.swipes.map((s) => s.adId));
  const nextId = deckOrder.find((id) => !seen.has(id));
  return nextId ? adById(nextId) : null;
}

function longevityTier(ad) {
  const days = ad.daysActive;
  const cls = days >= 75 ? "longevity-durable" : days <= 25 ? "longevity-short" : "longevity-mid";
  const label = ad.active ? `${days}d so far · still running` : `${days}d · ended`;
  return { cls, label };
}

function renderDeck() {
  const total = state.ads.length;
  const done = state.swipes.length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  els.deckProgressFill.style.width = `${pct}%`;
  els.datasetPill.textContent = state.isDemo
    ? `${DEMO_SOURCE_LABEL} (illustrative data): ${total} ads, ${done} swiped`
    : `${state.sourceLabel}: ${total} ads, ${done} swiped`;
  els.undoBtn.disabled = done === 0;

  const current = getNextUnswipedAd();
  if (!current) {
    els.deckCounter.textContent = `Completed (${done} of ${total})`;
    els.passBtn.disabled = true;
    els.approveBtn.disabled = true;
    els.adStage.innerHTML = `
      <div class="deck-done-card">
        <h3>Deck calibrated</h3>
        <p>You reviewed all ${total} ads in this library. Export your Markdown brief, regenerate fresh variants below, or import another ad library CSV.</p>
        <div class="header-actions">
          <button class="btn btn-primary" id="done-export-btn" type="button">Export Brief (.md)</button>
          <button class="btn" id="done-reset-btn" type="button">Swipe deck again</button>
        </div>
      </div>
    `;
    document.getElementById("done-export-btn")?.addEventListener("click", handleExportBrief);
    document.getElementById("done-reset-btn")?.addEventListener("click", handleResetSwipesOnly);
    return;
  }

  els.deckCounter.textContent = `Card ${Math.min(done + 1, total)} of ${total}`;
  els.passBtn.disabled = false;
  els.approveBtn.disabled = false;

  // Run length, status and start date stay hidden until after the swipe so the
  // calibration measures reactions to the creative, not to a longevity badge.
  const hookLabel = HOOK_LABELS[current.hookType] || current.hookType;
  const formatLabel = FORMAT_LABELS[current.format] || current.format;
  const platformLabel = PLATFORM_LABELS[current.platform] || current.platform;

  const linkHtml = isSafeHttpUrl(current.libraryUrl)
    ? `<a class="ad-source-link" href="${escapeHtml(current.libraryUrl)}" target="_blank" rel="noopener noreferrer">Ad library snapshot &nearr;</a>`
    : `<span class="ad-source-link">${state.isDemo ? "Illustrative demo record" : "Imported CSV record"}</span>`;

  els.adStage.innerHTML = `
    <article class="ad-card" id="active-ad-card" data-ad-id="${escapeHtml(current.id)}">
      <div class="ad-top">
        <div class="advertiser-block">
          <span class="advertiser-avatar" aria-hidden="true">${escapeHtml(initialsFor(current.advertiser))}</span>
          <div>
            <div class="advertiser-name">${escapeHtml(current.advertiser)}</div>
            <div class="advertiser-sub">${escapeHtml(platformLabel)} &middot; ${escapeHtml(current.sector)}</div>
          </div>
        </div>
        ${state.isDemo ? `<span class="tag tag-demo">Demo data</span>` : ""}
      </div>

      <div class="ad-creative-box">
        <div class="ad-tags">
          <span class="tag tag-accent">${escapeHtml(hookLabel)}</span>
          <span class="tag">${escapeHtml(formatLabel)}</span>
        </div>
        <h3 class="ad-headline">${escapeHtml(current.headline)}</h3>
        <p class="ad-body">${escapeHtml(current.primaryText)}</p>
        <div class="ad-cta-row">
          <span class="cta-chip">${escapeHtml(current.cta)}</span>
          ${linkHtml}
        </div>
      </div>
    </article>
  `;
}

function renderFollowUp() {
  const lastSwipe = state.swipes[state.swipes.length - 1];
  els.followupBox.classList.remove("is-like", "is-pass");

  const ad = lastSwipe ? adById(lastSwipe.adId) : null;
  if (!ad) {
    els.followupContext.hidden = true;
    els.followupContext.innerHTML = "";
    els.followupPrompt.textContent =
      "Swipe Pass or Approve on the first ad to unlock a one-click calibration question.";
    els.followupOptions.innerHTML = "";
    return;
  }

  els.followupBox.classList.add(lastSwipe.decision === "like" ? "is-like" : "is-pass");
  const tier = longevityTier(ad);
  els.followupContext.hidden = false;
  els.followupContext.innerHTML = `
    <span>About the ad you just ${lastSwipe.decision === "like" ? "approved" : "passed"}: <strong>${escapeHtml(ad.advertiser)}</strong>, &ldquo;${escapeHtml(ad.headline)}&rdquo;</span>
    <span class="followup-reveal">
      <span class="longevity-badge ${tier.cls}">${escapeHtml(tier.label)}</span>
      <span class="followup-started">Started ${escapeHtml(ad.startedAt)}</span>
    </span>
  `;

  const question = getFollowUpQuestion(ad, lastSwipe.decision);
  els.followupPrompt.textContent = question.prompt;

  els.followupOptions.innerHTML = question.options
    .map((opt, idx) => {
      const selected = lastSwipe.reason === opt.id ? "is-selected" : "";
      return `
        <button
          class="followup-btn ${selected}"
          type="button"
          data-reason-id="${escapeHtml(opt.id)}"
          aria-pressed="${lastSwipe.reason === opt.id ? "true" : "false"}"
        >
          <span class="followup-key">${idx + 1}</span>
          <span>${escapeHtml(opt.label)}</span>
        </button>
      `;
    })
    .join("");

  els.followupOptions.querySelectorAll(".followup-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectFollowUpReason(btn.dataset.reasonId);
    });
  });
}

function renderProfile(profile) {
  els.kpiSwiped.textContent = `${profile.swipedCount} / ${profile.totalAds}`;
  els.kpiSplit.textContent = `${profile.likedCount} approved, ${profile.passedCount} passed`;
  els.kpiLikedDays.textContent = profile.avgLikedDays !== null ? `${profile.avgLikedDays}d` : "--";
  els.kpiPassedDays.textContent = profile.avgPassedDays !== null ? `${profile.avgPassedDays}d` : "--";
  els.kpiMarketDays.textContent = `Library avg ${profile.marketAvgDays}d`;
  els.kpiRunning.textContent = `${profile.runningAdsCount} of ${profile.totalAds} still running`;
  els.longevityCaveat.textContent = longevityCaveat(profile);

  if (profile.longevityCorrelation !== null) {
    const sign = profile.longevityCorrelation > 0 ? "+" : "";
    els.kpiCorr.textContent = `r = ${sign}${profile.longevityCorrelation.toFixed(2)}`;
  } else if (profile.longevityGapDays !== null) {
    const sign = profile.longevityGapDays > 0 ? "+" : "";
    els.kpiCorr.textContent = `${sign}${profile.longevityGapDays}d gap`;
  } else {
    els.kpiCorr.textContent = "--";
  }
  els.alignmentMeta.textContent = profile.swipedCount
    ? `n = ${profile.swipedCount} (${profile.likedCount} approved / ${profile.passedCount} passed)`
    : "Calibrating";
  els.kpiAlignmentLabel.textContent = profile.alignmentLabel;

  const maxMarketDays = Math.max(1, ...profile.hooks.map((h) => h.avgMarketDays));

  els.hookChart.innerHTML = profile.hooks
    .map((h) => {
      const halfWidth = Math.min(50, Math.abs(h.tasteScore) / 2);
      const tasteStyle =
        h.tasteScore >= 0
          ? `left: 50%; width: ${halfWidth}%;`
          : `left: ${50 - halfWidth}%; width: ${halfWidth}%;`;
      const tasteCls = h.tasteScore >= 0 ? "is-pos" : "is-neg";
      const marketPct = Math.round((h.avgMarketDays / maxMarketDays) * 100);
      const scoreLabel = h.seen > 0 ? `${h.tasteScore > 0 ? "+" : ""}${h.tasteScore}` : "0";
      return `
        <div class="hook-row" data-hook="${escapeHtml(h.key)}">
          <div class="hook-row-head">
            <span class="hook-name">${escapeHtml(h.label)}</span>
            <span class="hook-stats">Taste ${scoreLabel} (${h.likes}L/${h.passes}P) &middot; ${h.avgMarketDays}d avg</span>
          </div>
          <div class="bar-stack">
            <div class="taste-track" title="Your taste score: ${scoreLabel}">
              <span class="taste-center"></span>
              <span class="taste-fill ${tasteCls}" style="${tasteStyle}"></span>
            </div>
            <div class="market-track" title="Library average days live: ${h.avgMarketDays}d">
              <div class="market-fill" style="width: ${marketPct}%"></div>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  if (profile.topTraits.length) {
    els.topTraitsList.innerHTML = profile.topTraits
      .map(
        (t) => `
          <li class="trait-item trait-keep">
            <span>${escapeHtml(t.label)}</span>
            <strong>+${t.tasteScore}</strong>
          </li>
        `
      )
      .join("");
  } else {
    els.topTraitsList.innerHTML = `<li class="trait-empty">Approve ads to lock winning traits (2+ swipes per trait).</li>`;
  }

  if (profile.avoidTraits.length) {
    els.avoidTraitsList.innerHTML = profile.avoidTraits
      .map(
        (t) => `
          <li class="trait-item trait-avoid">
            <span>${escapeHtml(t.label)}</span>
            <strong>${t.tasteScore}</strong>
          </li>
        `
      )
      .join("");
  } else {
    els.avoidTraitsList.innerHTML = `<li class="trait-empty">Pass weak ads to record guardrails (2+ swipes per trait).</li>`;
  }

  if (profile.blindSpots.length) {
    els.blindspotBox.hidden = false;
    els.blindspotList.innerHTML = profile.blindSpots
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
  } else {
    els.blindspotBox.hidden = true;
    els.blindspotList.innerHTML = "";
  }
}

function renderBuilder(profile) {
  const variants = generateAdVariants(profile, state.context, state.seedOffset);
  const avoidedNames = profile.avoidTraits.length
    ? profile.avoidTraits.map((t) => t.label).join(", ")
    : "none recorded yet";
  els.regenerateBtn.disabled = variants.length === 0;

  if (!variants.length) {
    els.constraintBar.textContent = `No approved hooks yet | avoiding [${avoidedNames}] | calibration ${profile.swipedCount}/${profile.totalAds} swipes.`;
    els.variantsGrid.innerHTML = `<p class="variants-empty">Approve at least one ad to generate variants.</p>`;
    return variants;
  }

  const topHookNames = variants.map((v) => v.hookLabel).join(", ");
  els.constraintBar.textContent = `Active constraints: hooks [${topHookNames}] | avoiding [${avoidedNames}] | calibration ${profile.swipedCount}/${profile.totalAds} swipes.`;

  els.variantsGrid.innerHTML = variants
    .map(
      (v) => `
        <article class="variant-card" data-variant="${v.variantNumber}">
          <div class="variant-head">
            <span class="variant-num">Variant ${v.variantNumber}</span>
            <div class="ad-tags">
              <span class="tag tag-accent">${escapeHtml(v.hookLabel)}</span>
              <span class="tag">${escapeHtml(v.formatLabel)}</span>
            </div>
          </div>
          <h3 class="variant-headline">${escapeHtml(v.headline)}</h3>
          <p class="variant-body">${escapeHtml(v.primaryText)}</p>
          ${v.warnings.map((w) => `<p class="variant-warning">${escapeHtml(w)}</p>`).join("")}
          <div class="variant-footer">
            <div class="variant-cta-row">
              <span class="cta-chip">${escapeHtml(v.cta)}</span>
              <button class="btn btn-subtle copy-variant-btn" type="button" data-copy-idx="${v.variantNumber - 1}">
                Copy variant
              </button>
            </div>
            <div class="variant-rationale">${escapeHtml(v.rationale)}</div>
          </div>
        </article>
      `
    )
    .join("");

  els.variantsGrid.querySelectorAll(".copy-variant-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const v = variants[Number(btn.dataset.copyIdx)];
      if (!v) return;
      const text = `${v.headline}\n\n${v.primaryText}\n\nCTA: ${v.cta}`;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied";
        setTimeout(() => {
          btn.textContent = "Copy variant";
        }, 1200);
      } catch {
        showToast("Clipboard unavailable in this browser context.", true);
      }
    });
  });

  return variants;
}

function renderAll() {
  const profile = computeTasteProfile(state.ads, state.swipes);
  renderDeck();
  renderFollowUp();
  renderProfile(profile);
  const variants = renderBuilder(profile);
  return { profile, variants };
}

function prefersReducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function recordSwipe(decision) {
  if (swipeInFlight) return;
  const current = getNextUnswipedAd();
  if (!current) return;

  const commit = () => {
    swipeInFlight = false;
    state.swipes.push({ adId: current.id, decision, reason: null });
    saveState();
    renderAll();
  };

  const cardEl = document.getElementById("active-ad-card");
  if (cardEl && !prefersReducedMotion()) {
    swipeInFlight = true;
    cardEl.classList.add(decision === "like" ? "swipe-right" : "swipe-left");
    setTimeout(commit, SWIPE_ANIMATION_MS);
  } else {
    commit();
  }
}

function selectFollowUpReason(reasonId) {
  const last = state.swipes[state.swipes.length - 1];
  if (!last || swipeInFlight) return;
  last.reason = last.reason === reasonId ? null : reasonId;
  saveState();
  renderAll();
}

function handleUndo() {
  if (!state.swipes.length || swipeInFlight) return;
  state.swipes.pop();
  saveState();
  renderAll();
}

function handleResetSwipesOnly() {
  state.swipes = [];
  state.deckSeed = newDeckSeed();
  rebuildDeckOrder();
  saveState();
  renderAll();
  showToast("Swipe deck reset and reshuffled. Start calibrating again.");
}

function syncContextInputs() {
  els.offerInput.value = state.context.offer;
  els.audienceInput.value = state.context.audience;
  els.proofInput.value = state.context.proof;
}

async function handleFullReset() {
  swipeInFlight = false;
  clearStoredState();
  state = freshState();
  syncContextInputs();
  try {
    await loadSeedAds();
    rebuildDeckOrder();
    renderAll();
    showToast("Session reset to the demo library.");
  } catch (err) {
    showToast(`Reset cleared your session but the demo library failed to load: ${err.message}`, true);
  }
}

function handleExportBrief() {
  const profile = computeTasteProfile(state.ads, state.swipes);
  const variants = generateAdVariants(profile, state.context, state.seedOffset);
  const md = generateCreativeBrief(profile, state.context, { variants });
  state.lastBriefMarkdown = md;

  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ppc-creative-brief-${new Date().toISOString().slice(0, 10)}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported Markdown brief (${profile.swipedCount} swipes calibrated).`);
}

function describeRejections(result, limit = 2) {
  const shown = result.rejected.slice(0, limit).map((r) => `line ${r.line}: ${r.errors.join("; ")}`);
  const more = result.rejected.length > limit ? ` (+${result.rejected.length - limit} more, see console)` : "";
  return shown.length ? ` First issues: ${shown.join(" | ")}${more}` : "";
}

async function handleCsvImport(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  let result;
  try {
    // Same schema validation as the CLI (scripts/import-ad-library-csv.mjs).
    result = importAdCsvText(await file.text(), { schema: adSchema });
  } catch (err) {
    showToast(`Failed to import CSV: ${err.message}`, true);
    return;
  }

  if (result.rejected.length || result.warnings.length) {
    console.warn("CSV import report", result);
  }
  if (!result.ads.length) {
    showToast(`Nothing imported from ${file.name}: ${formatImportSummary(result)}.${describeRejections(result)}`, true);
    return;
  }

  if (
    state.swipes.length &&
    !window.confirm(
      `Import ${result.ads.length} ads from ${file.name}? This replaces the current deck and clears your ${state.swipes.length} swipe(s).`
    )
  ) {
    return;
  }

  state.ads = result.ads;
  state.sourceLabel = file.name.slice(0, 120);
  state.isDemo = false;
  state.swipes = [];
  state.deckSeed = newDeckSeed();
  rebuildDeckOrder();
  const saved = saveState();
  renderAll();
  const storageNote = saved ? "" : " Browser storage is full, so this deck will not survive a reload.";
  showToast(
    `${file.name}: ${formatImportSummary(result)}.${describeRejections(result)}${storageNote}`,
    result.rejected.length > 0 || !saved
  );
}

function handleContextInput() {
  state.context = {
    offer: els.offerInput.value,
    audience: els.audienceInput.value,
    proof: els.proofInput.value
  };
  saveState();
  const profile = computeTasteProfile(state.ads, state.swipes);
  renderBuilder(profile);
}

function handleKeyboard(event) {
  // Only bare, non-repeating keys outside form fields; never hijack Alt+Arrow or Ctrl/Cmd+Z.
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target;
  if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ""))) return;

  if (event.key === "ArrowLeft") {
    event.preventDefault();
    recordSwipe("pass");
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    recordSwipe("like");
  } else if (event.key === "z" || event.key === "Z") {
    event.preventDefault();
    handleUndo();
  } else if (["1", "2", "3", "4"].includes(event.key)) {
    const idx = Number(event.key) - 1;
    const btn = els.followupOptions.querySelectorAll(".followup-btn")[idx];
    if (btn) {
      event.preventDefault();
      selectFollowUpReason(btn.dataset.reasonId);
    }
  }
}

async function loadSeedAds() {
  const res = await fetch("./data/demo-ads-seed.json");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  state.ads = await res.json();
  state.sourceLabel = DEMO_SOURCE_LABEL;
  state.isDemo = true;
}

async function loadSchema() {
  const res = await fetch("./schemas/ad-creative.schema.json");
  if (!res.ok) throw new Error(`schema HTTP ${res.status}`);
  return res.json();
}

async function restoreSession() {
  const stored = readStoredState();
  const saved = stored.value ? sanitizeSavedState(stored.value, { schema: adSchema }) : null;

  if (saved?.customAds) {
    state.ads = saved.customAds;
    state.sourceLabel = saved.sourceLabel || "Imported CSV";
    state.isDemo = false;
  } else {
    await loadSeedAds();
  }

  if (saved) {
    state.swipes = filterSwipesForAds(saved.swipes, state.ads);
    state.context = saved.context;
    state.seedOffset = saved.seedOffset;
    state.deckSeed = saved.deckSeed ?? newDeckSeed();
  }
  rebuildDeckOrder();

  if (stored.present && !saved) {
    clearStoredState();
    showToast("Your saved session could not be read and was reset.", true);
  } else if (saved?.droppedCustomAds) {
    showToast("Your saved CSV deck failed validation, so the demo library was loaded instead.", true);
  }
  saveState();
}

function attachListeners() {
  els.passBtn.addEventListener("click", () => recordSwipe("pass"));
  els.approveBtn.addEventListener("click", () => recordSwipe("like"));
  els.undoBtn.addEventListener("click", handleUndo);
  els.exportBtn.addEventListener("click", handleExportBrief);
  els.exportBottomBtn.addEventListener("click", handleExportBrief);
  els.resetBtn.addEventListener("click", handleFullReset);
  els.csvInput.addEventListener("change", handleCsvImport);
  els.offerInput.addEventListener("input", handleContextInput);
  els.audienceInput.addEventListener("input", handleContextInput);
  els.proofInput.addEventListener("input", handleContextInput);
  els.regenerateBtn.addEventListener("click", () => {
    state.seedOffset += 1;
    saveState();
    const profile = computeTasteProfile(state.ads, state.swipes);
    renderBuilder(profile);
  });
  document.addEventListener("keydown", handleKeyboard);
}

async function init() {
  // Listeners first: Reset must work even if restoring the session fails.
  attachListeners();

  try {
    adSchema = await loadSchema();
  } catch (err) {
    showToast(`Ad schema failed to load (${err.message}); CSV import is disabled.`, true);
    els.csvInput.disabled = true;
  }

  try {
    await restoreSession();
  } catch (err) {
    clearStoredState();
    state = freshState();
    await loadSeedAds();
    rebuildDeckOrder();
    showToast(`Saved session was invalid and has been reset (${err.message}).`, true);
  }

  syncContextInputs();
  renderAll();

  window.__ppcTrainer = {
    getState: () => {
      const profile = computeTasteProfile(state.ads, state.swipes);
      const variants = generateAdVariants(profile, state.context, state.seedOffset);
      return {
        adsCount: state.ads.length,
        sourceLabel: state.sourceLabel,
        isDemo: state.isDemo,
        deckSeed: state.deckSeed,
        deckOrder: [...deckOrder],
        swipes: state.swipes.map((s) => ({ ...s })),
        seedOffset: state.seedOffset,
        profile,
        variants,
        lastBriefMarkdown: state.lastBriefMarkdown
      };
    }
  };
}

init().catch((err) => {
  showToast(`Failed to initialize PPC Taste Trainer: ${err.message}. Use "Reset session" to start over.`, true);
});
