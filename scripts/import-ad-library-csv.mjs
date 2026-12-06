const VALID_PLATFORMS = new Set(["meta", "google", "linkedin"]);
const VALID_FORMATS = new Set(["image", "video", "carousel", "text"]);
const VALID_HOOKS = new Set([
  "pain-point",
  "social-proof",
  "contrarian",
  "data-stat",
  "offer",
  "curiosity"
]);

export function parseAdCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const input = String(text || "").replace(/^\uFEFF/, "");

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = (cells[idx] ?? "").trim();
    });
    return obj;
  });
}

export function inferHookType(headline, primaryText, explicitHook = "") {
  const clean = String(explicitHook || "").trim().toLowerCase();
  if (VALID_HOOKS.has(clean)) return clean;

  const text = `${headline || ""} ${primaryText || ""}`;
  if (/\b\d+%|\b\d+x\b|\b\d+\s+(days|hours|teams|directors)\b/i.test(text) && /audit|benchmark|inflated|cut|cold/i.test(text)) {
    return "data-stat";
  }
  if (/\b(free|%\s*off|discount|bonus|promo|claim|months free)\b/i.test(text)) {
    return "offer";
  }
  if (/\b(most|don't|stop believing|not the|fail because|myth)\b/i.test(text)) {
    return "contrarian";
  }
  if (/\b(how \d+|used by|trusted by|case study|teams cut)\b/i.test(text)) {
    return "social-proof";
  }
  if (/\b(secret|what happens|why\b|\?)/i.test(text)) {
    return "curiosity";
  }
  return "pain-point";
}

function normalizeDate(raw) {
  const str = String(raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

export function normalizeAdRow(row, index = 0) {
  const platformRaw = String(row.platform || "meta").trim().toLowerCase();
  const platform = VALID_PLATFORMS.has(platformRaw) ? platformRaw : "meta";

  const formatRaw = String(row.format || "image").trim().toLowerCase();
  const format = VALID_FORMATS.has(formatRaw) ? formatRaw : "image";

  const headline = String(row.headline || row.title || "Untitled ad").trim();
  const primaryText = String(row.primaryText || row.primary_text || row.body || headline).trim();
  const hookType = inferHookType(headline, primaryText, row.hookType || row.hook_type);
  const startedAt = normalizeDate(row.startedAt || row.started_at || row.start_date);

  let daysActive = Number(row.daysActive ?? row.days_active);
  if (!Number.isFinite(daysActive) || daysActive < 0) {
    const diff = Math.floor((Date.now() - new Date(startedAt).getTime()) / 86_400_000);
    daysActive = Math.max(0, diff);
  } else {
    daysActive = Math.round(daysActive);
  }

  const activeRaw = String(row.active ?? "true").trim().toLowerCase();
  const active = !(activeRaw === "false" || activeRaw === "0" || activeRaw === "no");

  const libraryUrlRaw = String(row.libraryUrl || row.library_url || row.url || "").trim();
  let libraryUrl = null;
  if (libraryUrlRaw) {
    try {
      new URL(libraryUrlRaw);
      libraryUrl = libraryUrlRaw;
    } catch {
      libraryUrl = null;
    }
  }

  return {
    id: String(row.id || `csv-ad-${index + 1}`),
    advertiser: String(row.advertiser || row.page_name || "Unknown advertiser").trim(),
    platform,
    sector: String(row.sector || "B2B Marketing").trim(),
    headline,
    primaryText: primaryText.length >= 5 ? primaryText : `${primaryText} creative preview`,
    cta: String(row.cta || "Learn more").trim(),
    format,
    hookType,
    daysActive,
    active,
    startedAt,
    libraryUrl
  };
}

export function importAdCsvText(csvText) {
  const rows = parseAdCsv(csvText);
  return rows.map((row, idx) => normalizeAdRow(row, idx));
}

if (typeof process !== "undefined" && process.argv && process.argv[1]) {
  const { resolve } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { readFileSync, writeFileSync } = await import("node:fs");
    const { validateAgainstSchema } = await import("./validate-schema.mjs");
    const inPath = process.argv[2];
    if (!inPath) {
      console.error("Usage: node scripts/import-ad-library-csv.mjs <input.csv> [output.json]");
      process.exit(1);
    }
    const schemaPath = fileURLToPath(new URL("../schemas/ad-creative.schema.json", import.meta.url));
    const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
    const ads = importAdCsvText(readFileSync(resolve(process.cwd(), inPath), "utf8"));
    for (const ad of ads) {
      const errs = validateAgainstSchema(ad, schema);
      if (errs.length) {
        throw new Error(`Imported ad "${ad.id}" failed schema validation: ${errs.join("; ")}`);
      }
    }
    const outPath = process.argv[3];
    if (outPath) {
      writeFileSync(resolve(process.cwd(), outPath), `${JSON.stringify(ads, null, 2)}\n`, "utf8");
      console.log(`Imported ${ads.length} validated ads -> ${outPath}`);
    } else {
      console.log(JSON.stringify(ads, null, 2));
    }
  }
}
