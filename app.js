import {
  HOOK_LABELS,
  FORMAT_LABELS,
  PLATFORM_LABELS,
  getFollowUpQuestion,
  computeTasteProfile,
  generateAdVariants,
  generateCreativeBrief
} from "./taste-model.js";
import { importAdCsvText } from "./scripts/import-ad-library-csv.mjs";

const STORAGE_KEY = "ppc-taste-trainer-v1";

const DEFAULT_CONTEXT = {
  offer: "B2B GTM & AI Workflow Advisory",
  audience: "UK Sales and Marketing leaders",
  proof: "cut campaign setup time by 42% across 14 teams"
};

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

let state = {
  ads: [],
  sourceLabel: "Public seed library",
  swipes: [],
  context: { ...DEFAULT_CONTEXT },
  seedOffset: 0,
  lastBriefMarkdown: ""
};

let toastTimer = null;

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  els.statusToast.textContent = message;
  els.statusToast.classList.toggle("is-error", isError);
  els.statusToast.hidden = false;
  toastTimer = setTimeout(() => {
    els.statusToast.hidden = true;
  }, 4500);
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

function saveState() {
  try {
    const payload = {
      customAds: state.sourceLabel !== "Public seed library" ? state.ads : null,
      sourceLabel: state.sourceLabel,
      swipes: state.swipes,
      context: state.context,
      seedOffset: state.seedOffset
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage quota or restricted mode; keep session live in memory.
  }
}

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getNextUnswipedAd() {
  const seen = new Set(state.swipes.map((s) => s.adId));
  return state.ads.find((ad) => !seen.has(ad.id)) || null;
}

function longevityTier(days) {
  if (days >= 75) return { cls: "longevity-durable", label: `${days}d live` };
  if (days <= 25) return { cls: "longevity-short", label: `${days}d run` };
  return { cls: "longevity-mid", label: `${days}d live` };
}

function renderDeck() {
  const total = state.ads.length;
  const done = state.swipes.length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  els.deckProgressFill.style.width = `${pct}%`;
  els.datasetPill.textContent = `${state.sourceLabel}: ${total} ads, ${done} swiped`;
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

  const tier = longevityTier(current.daysActive);
  const statusWord = current.active ? "Active" : "Ended";
  const hookLabel = HOOK_LABELS[current.hookType] || current.hookType;
  const formatLabel = FORMAT_LABELS[current.format] || current.format;
  const platformLabel = PLATFORM_LABELS[current.platform] || current.platform;

  const linkHtml = current.libraryUrl
    ? `<a class="ad-source-link" href="${escapeHtml(current.libraryUrl)}" target="_blank" rel="noopener noreferrer">Public library snapshot &nearr;</a>`
    : `<span class="ad-source-link">Imported CSV record</span>`;

  els.adStage.innerHTML = `
    <article class="ad-card" id="active-ad-card" data-ad-id="${escapeHtml(current.id)}">
      <div class="ad-top">
        <div class="advertiser-block">
          <span class="advertiser-avatar" aria-hidden="true">${escapeHtml(initialsFor(current.advertiser))}</span>
          <div>
            <div class="advertiser-name">${escapeHtml(current.advertiser)}</div>
            <div class="advertiser-sub">${escapeHtml(platformLabel)} &middot; ${escapeHtml(current.sector)} &middot; Started ${escapeHtml(current.startedAt)}</div>
          </div>
        </div>
        <span class="longevity-badge ${tier.cls}">${escapeHtml(tier.label)} &middot; ${statusWord}</span>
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

  if (!lastSwipe) {
    els.followupPrompt.textContent =
      "Swipe Pass or Approve on the first ad to unlock a one-click calibration question.";
    els.followupOptions.innerHTML = "";
    return;
  }

  const ad = state.ads.find((a) => a.id === lastSwipe.adId);
  if (!ad) return;

  els.followupBox.classList.add(lastSwipe.decision === "like" ? "is-like" : "is-pass");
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

  if (profile.longevityCorrelation === null) {
    els.kpiCorr.textContent = "--";
    els.alignmentMeta.textContent = "Calibrating";
  } else {
    const sign = profile.longevityCorrelation > 0 ? "+" : "";
    els.kpiCorr.textContent = `r = ${sign}${profile.longevityCorrelation.toFixed(2)}`;
    els.alignmentMeta.textContent = `r = ${sign}${profile.longevityCorrelation.toFixed(2)}`;
  }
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
            <div class="market-track" title="Market average days live: ${h.avgMarketDays}d">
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
    els.topTraitsList.innerHTML = `<li class="trait-empty">Approve ads to lock winning traits.</li>`;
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
    els.avoidTraitsList.innerHTML = `<li class="trait-empty">Pass weak ads to record guardrails.</li>`;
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
  const topHookNames = variants.map((v) => v.hookLabel).join(", ");
  const avoidedNames = profile.avoidTraits.length
    ? profile.avoidTraits.map((t) => t.label).join(", ")
    : "none recorded yet";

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

function recordSwipe(decision) {
  const current = getNextUnswipedAd();
  if (!current) return;

  const cardEl = document.getElementById("active-ad-card");
  if (cardEl) {
    cardEl.classList.add(decision === "like" ? "swipe-right" : "swipe-left");
  }

  state.swipes.push({
    adId: current.id,
    decision,
    reason: null
  });
  saveState();
  renderAll();
}

function selectFollowUpReason(reasonId) {
  const last = state.swipes[state.swipes.length - 1];
  if (!last) return;
  last.reason = last.reason === reasonId ? null : reasonId;
  saveState();
  renderAll();
}

function handleUndo() {
  if (!state.swipes.length) return;
  state.swipes.pop();
  saveState();
  renderAll();
}

function handleResetSwipesOnly() {
  state.swipes = [];
  saveState();
  renderAll();
  showToast("Swipe deck reset. Start calibrating again.");
}

async function handleFullReset() {
  localStorage.removeItem(STORAGE_KEY);
  state.swipes = [];
  state.context = { ...DEFAULT_CONTEXT };
  state.seedOffset = 0;
  state.sourceLabel = "Public seed library";
  els.offerInput.value = state.context.offer;
  els.audienceInput.value = state.context.audience;
  els.proofInput.value = state.context.proof;
  await loadSeedAds();
  renderAll();
  showToast("Session reset to the default 14-ad public library.");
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

async function handleCsvImport(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    const imported = importAdCsvText(text).ads;
    if (!imported.length) {
      showToast("CSV contained no valid ad rows.", true);
      return;
    }
    state.ads = imported;
    state.sourceLabel = file.name;
    state.swipes = [];
    saveState();
    renderAll();
    showToast(`Imported ${imported.length} ads from ${file.name}.`);
  } catch (err) {
    showToast(`Failed to import CSV: ${err.message}`, true);
  }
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
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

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
}

async function init() {
  const saved = loadSavedState();
  if (saved?.customAds && Array.isArray(saved.customAds) && saved.customAds.length) {
    state.ads = saved.customAds;
    state.sourceLabel = saved.sourceLabel || "Imported CSV";
  } else {
    await loadSeedAds();
  }

  if (saved) {
    if (Array.isArray(saved.swipes)) {
      const validIds = new Set(state.ads.map((a) => a.id));
      state.swipes = saved.swipes.filter((s) => validIds.has(s.adId));
    }
    if (saved.context) {
      state.context = { ...DEFAULT_CONTEXT, ...saved.context };
    }
    if (typeof saved.seedOffset === "number") {
      state.seedOffset = saved.seedOffset;
    }
  }

  els.offerInput.value = state.context.offer;
  els.audienceInput.value = state.context.audience;
  els.proofInput.value = state.context.proof;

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

  renderAll();

  window.__ppcTrainer = {
    getState: () => {
      const profile = computeTasteProfile(state.ads, state.swipes);
      const variants = generateAdVariants(profile, state.context, state.seedOffset);
      return {
        adsCount: state.ads.length,
        sourceLabel: state.sourceLabel,
        swipes: [...state.swipes],
        seedOffset: state.seedOffset,
        profile,
        variants,
        lastBriefMarkdown: state.lastBriefMarkdown
      };
    }
  };
}

init().catch((err) => {
  showToast(`Failed to initialize PPC Taste Trainer: ${err.message}`, true);
});
