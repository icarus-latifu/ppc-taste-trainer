# PPC Taste Trainer and Ad Builder

Swipe through Meta, LinkedIn, and Google ad creatives and judge them on the copy alone. After each swipe the app reveals how long the ad ran (days active) and asks one follow-up question. Your approvals are compared with ad longevity, which is a weak proxy for performance, and then constrain a set of generated ad copy variants plus a Markdown creative brief.

> **Demo data.** `data/demo-ads-seed.json` is an illustrative, hand-written library: the advertisers, copy and run lengths are invented and do not come from any real ad library. Import your own Meta / LinkedIn / Google ad library export to work with real ads.

## What it does

- Ships with 14 schema-valid **demo** ad records (`data/demo-ads-seed.json`) and a CSV importer shared by the browser and the CLI (`scripts/import-ad-library-csv.mjs`).
- Hides run length and status until after each swipe, and shuffles the deck per session (seeded, so Undo and reload are stable).
- Computes hook, format, platform and CTA taste scores (`taste-model.js`), shrunk toward neutral for small samples.
- Reports longevity alignment honestly: the approved-vs-passed average-days gap with n, and Pearson `r` only once there are 8+ swipes with 3+ approvals and 3+ passes. Strength is labelled from a two-sided t-test p-value (dependency-free incomplete-beta implementation), so weak results read "not significant". Ads that are still running have not finished their run, so their days active is a lower bound.
- Generates up to 3 constrained ad copy variants grounded only in hooks you approved (none until you approve an ad). Copy only uses the offer, audience and proof point you type in.
- Persists a versioned (`v: 2`), validated session in `localStorage` and exports a Markdown brief. No external API keys or network calls beyond loading local files.

## CSV import

Headers are matched case-insensitively with common export aliases (for example `Ad name`, `Page name`, `Days active`, `Start date`, `Status`). Comma, semicolon and tab delimiters are detected automatically; quoted fields, CRLF and a UTF-8 BOM are supported.

Rows are rejected (with a reason per line) when the headline, platform, format, status or start date is missing or invalid, when days active is not a number, or when a URL is not http(s). The importer never fills those in. `daysActive` may be omitted when a start date (and optionally an end date) is present. Duplicate ids are renamed. The UI reports `N imported, M rejected`; the CLI prints the same and exits non-zero when rows were rejected.

```bash
node scripts/import-ad-library-csv.mjs export.csv ads.json
```

## Quick start

```bash
# Run unit, schema, importer, state, server and perf tests
npm test

# Serve locally on http://127.0.0.1:4173 (zero-dependency node:http server)
npm run serve
```

## License

MIT. See [LICENSE](LICENSE).
