// Ad library CSV importer shared by the browser app and the CLI.
// Invalid rows are rejected with per-row reasons; nothing is silently invented.
import { isSafeHttpUrl, isValidIsoDate, validateAgainstSchema } from "./validate-schema.mjs";

const VALID_HOOKS = new Set([
  "pain-point",
  "social-proof",
  "contrarian",
  "data-stat",
  "offer",
  "curiosity"
]);

// Header aliases, matched case-insensitively after stripping spaces, "_" and "-".
// Includes common Meta Ad Library / LinkedIn Ad Library export names.
const HEADER_ALIASES = {
  id: ["id", "adid", "adarchiveid", "libraryid", "adlibraryid", "creativeid"],
  advertiser: ["advertiser", "advertisername", "pagename", "page", "company", "companyname", "brand", "accountname"],
  platform: ["platform", "platforms", "network", "channel", "publisherplatform", "publisherplatforms"],
  sector: ["sector", "industry", "category", "vertical"],
  headline: ["headline", "title", "adtitle", "adheadline", "adname", "adcreativelinktitle", "adcreativelinktitles"],
  primaryText: ["primarytext", "body", "adbody", "bodytext", "text", "adtext", "adcopy", "copy", "introductorytext", "adcreativebody", "adcreativebodies", "description"],
  cta: ["cta", "calltoaction", "ctatext", "calltoactiontype", "button", "buttontext"],
  format: ["format", "adformat", "mediatype", "creativetype", "creativeformat", "adtype"],
  hookType: ["hooktype", "hook"],
  daysActive: ["daysactive", "dayslive", "daysrunning", "runtimedays", "durationdays", "duration"],
  active: ["active", "isactive", "status", "adstatus", "activestatus", "state"],
  startedAt: ["startedat", "startdate", "start", "started", "adstartdate", "adstarttime", "adcreationtime", "addeliverystarttime", "firstshown", "launchdate", "firstseen"],
  endedAt: ["endedat", "enddate", "end", "ended", "adenddate", "adstoptime", "addeliverystoptime", "lastshown", "lastseen", "stopdate"],
  libraryUrl: ["libraryurl", "url", "adlibraryurl", "link", "adsnapshoturl", "snapshoturl", "previewurl", "adurl"]
};

const ALIAS_LOOKUP = new Map();
// Lower rank = more specific alias. When several columns map to one field,
// the best-ranked non-empty column wins (e.g. "Headline" beats "Ad name").
const ALIAS_RANK = new Map();
for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
  aliases.forEach((alias, rank) => {
    ALIAS_LOOKUP.set(alias, field);
    ALIAS_RANK.set(alias, rank);
  });
}

const PLATFORM_ALIASES = {
  meta: ["meta", "metaads", "facebook", "facebookads", "fb", "instagram", "instagramads", "ig", "messenger", "audiencenetwork"],
  linkedin: ["linkedin", "linkedinads", "li", "linkedinadlibrary"],
  google: ["google", "googleads", "adwords", "googlesearch", "googlesearchads", "search", "youtube", "googledisplay"]
};
const PLATFORM_LOOKUP = new Map();
for (const [platform, aliases] of Object.entries(PLATFORM_ALIASES)) {
  for (const alias of aliases) PLATFORM_LOOKUP.set(alias, platform);
}

const FORMAT_ALIASES = {
  image: ["image", "static", "staticimage", "singleimage", "photo", "picture", "display"],
  video: ["video", "reel", "reels", "story", "stories", "shortvideo"],
  carousel: ["carousel", "multiimage", "document", "documentad", "slideshow"],
  text: ["text", "textad", "search", "searchad", "responsivesearchad", "rsa", "expandedtextad"]
};
const FORMAT_LOOKUP = new Map();
for (const [format, aliases] of Object.entries(FORMAT_ALIASES)) {
  for (const alias of aliases) FORMAT_LOOKUP.set(alias, format);
}

const TRUE_VALUES = new Set(["true", "yes", "y", "1", "active", "live", "running", "on"]);
const FALSE_VALUES = new Set(["false", "no", "n", "0", "ended", "inactive", "paused", "stopped", "completed", "archived", "off"]);

const normalizeKey = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function sniffDelimiter(text) {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) break;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  let best = ",";
  for (const d of [";", "\t"]) if (counts[d] > counts[best]) best = d;
  return best;
}

/**
 * RFC 4180-style parser with delimiter sniffing (comma, semicolon, tab), CRLF and BOM support.
 * Returns { delimiter, header: string[], records: [{ line, cells: string[] }] }.
 * Throws on an unterminated quoted field instead of swallowing the rest of the file.
 */
export function parseCsvRecords(text) {
  const input = String(text || "").replace(/^﻿/, "");
  const delimiter = sniffDelimiter(input);
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let fieldStart = true;
  let line = 1;
  let rowLine = 1;
  let quoteLine = 1;

  const endRow = () => {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) records.push({ line: rowLine, cells: row });
    row = [];
    field = "";
    fieldStart = true;
  };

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
        if (ch === "\n") line++;
        field += ch;
      }
    } else if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
      quoteLine = line;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
      fieldStart = true;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      endRow();
      line++;
      rowLine = line;
    } else {
      field += ch;
      fieldStart = false;
    }
  }
  if (inQuotes) {
    throw new Error(`Unterminated quoted field starting on line ${quoteLine}`);
  }
  if (field.length > 0 || row.length > 0) endRow();

  const [headerRecord, ...rest] = records;
  return { delimiter, header: headerRecord ? headerRecord.cells.map((h) => h.trim()) : [], records: rest };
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

/** Accepts YYYY-MM-DD, YYYY/MM/DD or an ISO timestamp; returns YYYY-MM-DD or null. */
export function parseDate(raw) {
  const str = String(raw ?? "").trim();
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(str);
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return isValidIsoDate(iso) ? iso : null;
}

export function parsePlatform(raw) {
  for (const token of String(raw ?? "").split(/[,;|/]+/)) {
    const hit = PLATFORM_LOOKUP.get(normalizeKey(token));
    if (hit) return hit;
  }
  return null;
}

export function parseBoolean(raw) {
  const key = String(raw ?? "").trim().toLowerCase();
  if (TRUE_VALUES.has(key)) return true;
  if (FALSE_VALUES.has(key)) return false;
  return null;
}

function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/**
 * Normalize one row (keyed by canonical field names). Returns { ad, errors }.
 * Cosmetic fields fall back (advertiser, sector, cta, primaryText); data the model relies on
 * (platform, format, active, start date, days active) must be present and valid.
 */
export function normalizeAdRow(row, { today } = {}) {
  const errors = [];
  const get = (key) => String(row[key] ?? "").trim();

  const headline = get("headline");
  if (headline.length < 2) errors.push("headline is empty");

  const platform = parsePlatform(get("platform"));
  if (!platform) errors.push(get("platform") ? `unknown platform "${get("platform")}"` : "platform is empty");

  const format = FORMAT_LOOKUP.get(normalizeKey(get("format"))) || null;
  if (!format) errors.push(get("format") ? `unknown format "${get("format")}"` : "format is empty");

  const startedAt = parseDate(get("startedAt"));
  if (!startedAt) errors.push(get("startedAt") ? `invalid start date "${get("startedAt")}" (use YYYY-MM-DD)` : "start date is empty");

  let endedAt = null;
  if (get("endedAt")) {
    endedAt = parseDate(get("endedAt"));
    if (!endedAt) errors.push(`invalid end date "${get("endedAt")}" (use YYYY-MM-DD)`);
  }

  let active = get("active") ? parseBoolean(get("active")) : endedAt ? false : null;
  if (active === null) {
    errors.push(get("active") ? `unrecognised active/status value "${get("active")}"` : "active/status is empty");
  }

  let daysActive = null;
  const daysRaw = get("daysActive");
  if (daysRaw) {
    if (/^\d+(\.\d+)?$/.test(daysRaw)) daysActive = Math.round(Number(daysRaw));
    else errors.push(`daysActive must be a non-negative number, got "${daysRaw}"`);
  } else if (startedAt) {
    const todayIso = (today instanceof Date ? today : new Date()).toISOString().slice(0, 10);
    const until = endedAt || todayIso;
    const diff = daysBetween(startedAt, until);
    if (diff < 0) errors.push(`start date ${startedAt} is after ${endedAt ? "end date" : "today"}`);
    else daysActive = diff;
  } else {
    errors.push("daysActive is empty and cannot be derived without a start date");
  }

  const libraryUrlRaw = get("libraryUrl");
  if (libraryUrlRaw && !isSafeHttpUrl(libraryUrlRaw)) {
    errors.push(`library URL must be http(s), got "${libraryUrlRaw.slice(0, 60)}"`);
  }

  const primaryTextRaw = get("primaryText") || headline;
  const ad = {
    id: get("id"),
    advertiser: get("advertiser") || "Unknown advertiser",
    platform,
    sector: get("sector") || "Unspecified",
    headline,
    primaryText: primaryTextRaw.length >= 5 ? primaryTextRaw : `${primaryTextRaw} (no body copy)`,
    cta: get("cta") || "Learn more",
    format,
    hookType: inferHookType(headline, primaryTextRaw, get("hookType")),
    daysActive,
    active,
    startedAt,
    libraryUrl: libraryUrlRaw && isSafeHttpUrl(libraryUrlRaw) ? libraryUrlRaw : null
  };
  return { ad, errors };
}

/**
 * Parse, normalize and validate an ad library CSV.
 * Returns { ads, rejected: [{ line, errors }], warnings, ignoredColumns, delimiter }.
 * Throws when the file cannot be parsed or has no usable headline column.
 * Pass the JSON schema as options.schema to run the same validation as the CLI.
 */
export function importAdCsvText(csvText, options = {}) {
  const { schema = null, today } = options;
  const { delimiter, header, records } = parseCsvRecords(csvText);
  if (!header.length) throw new Error("CSV is empty");

  const columnFields = header.map((h) => ALIAS_LOOKUP.get(normalizeKey(h)) || null);
  // Column indexes in priority order: best alias rank first, then left to right.
  const columnOrder = header
    .map((h, i) => ({ i, rank: ALIAS_RANK.get(normalizeKey(h)) ?? Infinity }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((c) => c.i);
  const ignoredColumns = header.filter((h, i) => h && !columnFields[i]);
  if (!columnFields.includes("headline")) {
    throw new Error(
      `CSV has no headline column (found: ${header.join(", ") || "none"}). Expected one of: headline, title, ad name`
    );
  }

  const ads = [];
  const rejected = [];
  const warnings = [];
  const usedIds = new Set();

  records.forEach((record, idx) => {
    const row = {};
    for (const i of columnOrder) {
      const field = columnFields[i];
      if (field && !(field in row && String(row[field]).trim())) row[field] = record.cells[i] ?? "";
    }
    if (record.cells.length > header.length && record.cells.slice(header.length).some((c) => c.trim())) {
      warnings.push(`Line ${record.line}: ${record.cells.length - header.length} extra cell(s) ignored`);
    }

    const { ad, errors } = normalizeAdRow(row, { today });
    let id = ad.id || `csv-ad-${idx + 1}`;
    if (!errors.length && schema) errors.push(...validateAgainstSchema({ ...ad, id }, schema));
    if (errors.length) {
      rejected.push({ line: record.line, errors });
      return;
    }

    if (usedIds.has(id)) {
      let n = 2;
      while (usedIds.has(`${id}-${n}`)) n++;
      warnings.push(`Line ${record.line}: duplicate id "${id}" renamed to "${id}-${n}"`);
      id = `${id}-${n}`;
    }
    usedIds.add(id);
    ads.push({ ...ad, id });
  });

  return { ads, rejected, warnings, ignoredColumns, delimiter };
}

export function formatImportSummary(result) {
  return `${result.ads.length} imported, ${result.rejected.length} rejected`;
}

if (typeof process !== "undefined" && process.argv && process.argv[1]) {
  const { resolve } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { readFileSync, writeFileSync } = await import("node:fs");
    const inPath = process.argv[2];
    if (!inPath) {
      console.error("Usage: node scripts/import-ad-library-csv.mjs <input.csv> [output.json]");
      process.exit(1);
    }
    const schemaPath = fileURLToPath(new URL("../schemas/ad-creative.schema.json", import.meta.url));
    const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
    const result = importAdCsvText(readFileSync(resolve(process.cwd(), inPath), "utf8"), { schema });
    for (const r of result.rejected) console.error(`Rejected line ${r.line}: ${r.errors.join("; ")}`);
    for (const w of result.warnings) console.error(`Warning: ${w}`);
    if (result.ignoredColumns.length) console.error(`Ignored columns: ${result.ignoredColumns.join(", ")}`);
    const outPath = process.argv[3];
    if (outPath) {
      writeFileSync(resolve(process.cwd(), outPath), `${JSON.stringify(result.ads, null, 2)}\n`, "utf8");
      console.error(`${formatImportSummary(result)} -> ${outPath}`);
    } else {
      console.log(JSON.stringify(result.ads, null, 2));
      console.error(formatImportSummary(result));
    }
    // Non-zero exit when any row was rejected so scripted imports notice.
    process.exitCode = result.rejected.length ? 1 : 0;
  }
}
