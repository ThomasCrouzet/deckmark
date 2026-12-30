# Performance import fixture

`benchmark-interactions.json` is a real report written by
`scripts/benchmark-interactions.mjs`, not a hand-authored file. The end-to-end
test `e2e/performance-dashboard.spec.ts` imports it into the performance
dashboard to prove that the dashboard reads a benchmark report and shows its
corpus version.

Provenance of the run that produced the file:

- Command: `BASE_PATH='' npm run build` then
  `node scripts/benchmark-interactions.mjs --runs 3 --interactions documentSwitch,search,modeSwitchRead --output e2e/fixtures/performance/benchmark-interactions.json`
  (the absolute output path is recorded in the report's `command` field).
- Source revision: `16ef2a79835856c2cecb34541db5cf6b274a9da0` (recorded in the
  report's `build.source` field).
- Environment: Apple M4 (arm64, 10 logical processors, 16 GB), macOS 27.3.1
  (Darwin kernel 27.3.0), Node 22.24.0, headless Chromium 161.0.8219.4, web
  edition build. The report's `environment` field records the same data.
- Corpus: `library-900` version 1, SHA-256
  `f3ddc93ee83c83134eb3869b616319821e224a1b6fc870cc42b5a4d5e3e14580`.
- Date: 2026-12-29 (UTC).

The numbers in the file are measurements of one run on that Mac with three
samples per interaction. They are an import fixture for the dashboard test,
not a performance result and not a budget proof; the budget status of the run
is `invalid` (machine class `unclassified`, insufficient samples).
