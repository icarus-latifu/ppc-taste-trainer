# PPC Taste Trainer and Ad Builder

Swipe through public Meta, LinkedIn, and Google ad library snapshots carrying real days-active longevity metrics. One adaptive follow-up question per swipe maps creative taste against market longevity and generates constrained ad copy variants plus a Markdown creative brief.

## What it does

- Ships with 14 schema-valid B2B ad snapshots (`data/public-ads-seed.json`) and a browser/CLI CSV importer (`scripts/import-ad-library-csv.mjs`).
- Computes live hook, format, platform, and CTA taste scores alongside Pearson correlation (`r`) against ad days-active longevity (`taste-model.js`).
- Persists calibration state locally in `localStorage`, regenerates 3 constrained ad copy variants on click, and exports a Markdown creative brief with zero external API keys required.

## Quick start

```bash
# Run unit, schema, CSV import, and 500-ad perf tests
npm test

# Serve locally on http://127.0.0.1:4173 (zero-dependency node:http server)
npm run serve
```

## License

MIT. See [LICENSE](LICENSE).
