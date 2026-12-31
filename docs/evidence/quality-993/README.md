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

- `interactions-b0101-run2.json` and `interactions-b0101-run3.json`: output of
  `scripts/benchmark-interactions.mjs` (`--runs 20`, machine class
  `desktop-browser-4core`) on the `library-900` corpus, source `bbb45763`, web
  edition production build, headless Chromium 161.0.8219.4 on a Lenovo laptop
  (AMD Ryzen 7 5800H, x64, 16 logical processors, 32 GB) with Linux and Node
  22.23.4, produced on 2026-12-31. Each report records its host load average in
  `environment.loadAverage`. `run2` is the published series of the 2026-12-31
  table in `docs/PERFORMANCE.md`; `run3` started under load1 2.24 and its tail
  is not published. A first series that started at load1 5.81 and ended at
  30.41 was repeated and is not committed.
