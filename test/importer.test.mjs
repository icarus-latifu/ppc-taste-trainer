import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatImportSummary,
  importAdCsvText,
  parseBoolean,
  parseCsvRecords,
  parseDate,
  parsePlatform
} from "../scripts/import-ad-library-csv.mjs";
import { isSafeHttpUrl, validateAgainstSchema } from "../scripts/validate-schema.mjs";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA = JSON.parse(readFileSync(resolve(APP_ROOT, "schemas/ad-creative.schema.json"), "utf8"));
const TODAY = new Date("2026-12-06T12:00:00Z");
const run = (csv) => importAdCsvText(csv, { schema: SCHEMA, today: TODAY });

const HEADER = "id,advertiser,platform,sector,headline,primaryText,cta,format,daysActive,active,startedAt";

test("imports a valid row and produces a schema-valid record", () => {
  const csv = `${HEADER}
csv-1,Beacon Events,linkedin,B2B Events,"62% of event sponsors renew on proof, not slides","We audited 30 London conferences to see what drives sponsor retention.",Read benchmark,carousel,74,true,2026-09-23`;
  const result = run(csv);
  assert.equal(result.ads.length, 1);
  assert.equal(result.rejected.length, 0);
  assert.equal(result.ads[0].hookType, "data-stat");
  assert.equal(result.ads[0].headline, "62% of event sponsors renew on proof, not slides");
  assert.deepEqual(validateAgainstSchema(result.ads[0], SCHEMA), []);
  assert.equal(formatImportSummary(result), "1 imported, 0 rejected");
});

test("quoting, escaped quotes, embedded newlines, CRLF and BOM keep working", () => {
  const csv = `﻿${HEADER}\r\nq-1,"Acme, Inc.",meta,SaaS,"He said ""hi""","Line one\r\nline two of the body",Learn more,image,10,yes,2026-10-01\r\n`;
  const { ads, rejected } = run(csv);
  assert.equal(rejected.length, 0);
  assert.equal(ads[0].id, "q-1");
  assert.equal(ads[0].advertiser, "Acme, Inc.");
  assert.equal(ads[0].headline, 'He said "hi"');
  assert.equal(ads[0].primaryText, "Line one\r\nline two of the body");
});

test("case-insensitive header aliases from Meta / LinkedIn style exports", () => {
  const csv = `Ad ID,Page Name,Platform,Ad Name,Ad Body,Call To Action,Media Type,Days Active,Status,Start Date
m-1,Foundry,LinkedIn Ads,Routing checklist for RevOps,We audited 38 pipelines.,Download checklist,Carousel,40,Active,2026-10-01`;
  const { ads, rejected, ignoredColumns } = run(csv);
  assert.deepEqual(rejected, []);
  assert.deepEqual(ignoredColumns, []);
  assert.equal(ads[0].headline, "Routing checklist for RevOps");
  assert.equal(ads[0].platform, "linkedin");
  assert.equal(ads[0].format, "carousel");
  assert.equal(ads[0].daysActive, 40);
  assert.equal(ads[0].active, true);
});

test("a specific Headline column wins over a generic Ad Name column regardless of order", () => {
  const csv = `Ad Name,Advertiser,Platform,Headline,Body,CTA,Format,Days Active,Status,Start Date
internal-label-7,Acme,meta,Cut churn; keep revenue,We measured 40 teams.,Download report,image,80,active,2026-08-01
,Acme,meta,,Fallback body,Download report,image,30,active,2026-08-01`;
  const { ads, rejected } = run(csv);
  assert.equal(ads[0].headline, "Cut churn; keep revenue");
  // When the preferred column is blank, the next alias still fills the field.
  assert.equal(rejected.length, 1);
  const csv2 = `Ad Name,Advertiser,Platform,Headline,Body,CTA,Format,Days Active,Status,Start Date
Only the ad name,Acme,meta,,Body text,Download report,image,30,active,2026-08-01`;
  assert.equal(run(csv2).ads[0].headline, "Only the ad name");
});

test("sniffs semicolon and tab delimiters", () => {
  const semi = `Headline;Platform;Format;Days Active;Active;Start Date
Semi ad headline;google;text;12;no;2026-11-01`;
  const tab = "Headline\tPlatform\tFormat\tDays Active\tActive\tStart Date\nTab ad headline\tmeta\tvideo\t5\t1\t2026-11-20";
  assert.equal(parseCsvRecords(semi).delimiter, ";");
  assert.equal(parseCsvRecords(tab).delimiter, "\t");
  const a = run(semi);
  const b = run(tab);
  assert.equal(a.ads[0].headline, "Semi ad headline");
  assert.equal(a.ads[0].active, false);
  assert.equal(b.ads[0].headline, "Tab ad headline");
  assert.equal(b.ads[0].platform, "meta");
});

test("unknown headers without a headline column fail loudly instead of 'Untitled ad' rows", () => {
  assert.throws(() => run("Foo,Bar\n1,2"), /no headline column/);
  const { ignoredColumns } = run("Headline,Platform,Format,Days Active,Active,Start Date,Mystery\nHello there,meta,image,3,true,2026-11-01,x");
  assert.deepEqual(ignoredColumns, ["Mystery"]);
});

test("platform aliases and boolean parsing", () => {
  assert.equal(parsePlatform("LinkedIn Ads"), "linkedin");
  assert.equal(parsePlatform("Facebook, Instagram"), "meta");
  assert.equal(parsePlatform("Google Ads"), "google");
  assert.equal(parsePlatform("TikTok"), null);
  for (const v of ["true", "YES", "y", "active", "1"]) assert.equal(parseBoolean(v), true, v);
  for (const v of ["false", "No", "n", "ended", "inactive", "0"]) assert.equal(parseBoolean(v), false, v);
  assert.equal(parseBoolean("maybe"), null);
  assert.equal(parseBoolean(""), null);
});

test("dates are validated against the calendar", () => {
  assert.equal(parseDate("2026-09-01"), "2026-09-01");
  assert.equal(parseDate("2026/9/1"), "2026-09-01");
  assert.equal(parseDate("2026-09-01T10:00:00Z"), "2026-09-01");
  assert.equal(parseDate("2026-13-45"), null);
  assert.equal(parseDate("2026-02-30"), null);
  assert.equal(parseDate("next tuesday"), null);
});

test("invalid rows are rejected with per-row reasons; nothing becomes 0 or NaN", () => {
  const csv = `${HEADER}
ok-1,A,meta,S,Valid headline here,Valid body text,Learn more,image,30,true,2026-10-01
bad-date,A,meta,S,Bad date row,Body text here,Learn more,image,30,true,2026-13-45
bad-platform,A,TikTok,S,Wrong platform row,Body text here,Learn more,image,30,true,2026-10-01
bad-active,A,meta,S,Ambiguous status row,Body text here,Learn more,image,30,maybe,2026-10-01
bad-days,A,meta,S,Days not numeric,Body text here,Learn more,image,lots,true,2026-10-01
no-headline,A,meta,S,,Body text here,Learn more,image,30,true,2026-10-01
derived,A,meta,S,Days derived from start,Body text here,Learn more,image,,true,2026-11-06`;
  const result = run(csv);
  assert.deepEqual(result.ads.map((a) => a.id), ["ok-1", "derived"]);
  assert.equal(result.ads[1].daysActive, 30);
  assert.equal(formatImportSummary(result), "2 imported, 5 rejected");
  const byLine = Object.fromEntries(result.rejected.map((r) => [r.line, r.errors.join("; ")]));
  assert.match(byLine[3], /invalid start date "2026-13-45"/);
  assert.match(byLine[4], /unknown platform "TikTok"/);
  assert.match(byLine[5], /unrecognised active\/status value "maybe"/);
  assert.match(byLine[6], /daysActive must be a non-negative number/);
  assert.match(byLine[7], /headline is empty/);
  for (const ad of result.ads) assert.ok(Number.isInteger(ad.daysActive));
});

test("'ended' and 'N' become active=false", () => {
  const csv = `Headline,Platform,Format,Days Active,Active,Start Date
First ended ad,meta,image,5,ended,2026-11-01
Second no ad,meta,image,5,N,2026-11-01`;
  assert.deepEqual(run(csv).ads.map((a) => a.active), [false, false]);
});

test("an unterminated quote throws instead of swallowing the rest of the file", () => {
  const csv = `${HEADER}
u-1,A,meta,S,"Broken headline,Body,Learn more,image,3,true,2026-10-01
u-2,A,meta,S,Next row,Body text,Learn more,image,3,true,2026-10-01`;
  assert.throws(() => run(csv), /Unterminated quoted field starting on line 2/);
});

test("duplicate ids are renamed so every card is reachable", () => {
  const csv = `${HEADER}
dup,A,meta,S,First headline,Body text,Learn more,image,3,true,2026-10-01
dup,A,meta,S,Second headline,Body text,Learn more,image,4,true,2026-10-01`;
  const result = run(csv);
  assert.deepEqual(result.ads.map((a) => a.id), ["dup", "dup-2"]);
  assert.match(result.warnings[0], /duplicate id "dup" renamed/);
});

test("javascript: and other non-http URLs are rejected in importer and schema", () => {
  const csv = `${HEADER},libraryUrl
x-1,A,meta,S,Evil link row,Body text,Learn more,image,3,true,2026-10-01,javascript:alert(1)
x-2,A,meta,S,Good link row,Body text,Learn more,image,3,true,2026-10-01,https://example.com/ad/1`;
  const result = run(csv);
  assert.deepEqual(result.ads.map((a) => a.id), ["x-2"]);
  assert.equal(result.ads[0].libraryUrl, "https://example.com/ad/1");
  assert.match(result.rejected[0].errors[0], /library URL must be http\(s\)/);

  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "/relative"]) {
    assert.equal(isSafeHttpUrl(bad), false, bad);
  }
  const ad = { ...result.ads[0], libraryUrl: "javascript:alert(1)" };
  assert.match(validateAgainstSchema(ad, SCHEMA).join(), /expected an http\(s\) URL/);
});
