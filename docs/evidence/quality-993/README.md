# Evidence for docs/PERFORMANCE.md (issue #993)

Raw reports behind the numbers that `docs/PERFORMANCE.md` quotes, committed so a
reader of the repository can open them. Each file records its own provenance.

- `interactions-head.json`: output of `scripts/benchmark-interactions.mjs`
  (`--runs 20`) on the `library-900` corpus, source `02fd0dd`, web edition
  production build, headless Chromium on an Apple M4 with macOS 27.3.1
  (Darwin kernel 27.3.0). The `command` and `build` fields record the run.
- `switch-head.cpuprofile`: Chromium CPU profile of 12 document switches on the
  same head, referenced by the idle-time analysis in `docs/PERFORMANCE.md`.
- `native-wkwebview.json`: output of `scripts/benchmark-local.mjs --target native`
  on a debug `native-smoke` binary, source `02fd0dd`, macOS WKWebView. The
  `source` and `environment` fields record the run.

All three were produced on 2026-12-29 on an Apple M4 Mac with 16 GB.
They are evidence for the quoted tables, not current budget results.
