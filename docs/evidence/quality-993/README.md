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

- `interactions-993-base-a4f0998b.json` and
  `interactions-993-head-3657dd76.json`: output of
  `scripts/benchmark-interactions.mjs` (`--runs 20`, machine class
  `desktop-browser-4core`, interaction `modeSwitchEditLarge`) on the
  `library-900` corpus, web edition production builds of origin/main
  `a4f0998b` and of head `3657dd76`, headless Chromium 161.0.8219.4 on the
  same Lenovo laptop with Linux and Node 22.23.4, produced on 2026-12-31.
  Twenty sequential runs per build, build A then build B inside one hold of
  the shared browser lock; load1 3.57 to 6.74 during the runs. These two
  reports are the budget numbers of the last row of the changes table in
  `docs/PERFORMANCE.md`.
- `samples-993-pair0.jsonl`, `samples-993-pair1.jsonl` and
  `samples-993-pair2.jsonl`: raw samples of the three interleaved mode-switch
  pairs (AB, BA, AB, 10 samples per half, both halves of a pair inside one
  lock hold) between the same two builds, produced on 2026-12-31 with the
  harness of the first measurement lane; load1 1.34 to 2.77 during the runs.
  Each line records the TaskDuration delta around one Source-to-Edit switch
  up to the settled containment state, the in-page `frameMs`, the class state
  at the connect and load1.
- `heights-993.jsonl`: raw height records of the five proof fixtures
  (bench-large, tall-tables, long-prose, period-30, images-lists), two samples
  per fixture and build, in normal mode and in real mode (containment
  overridden off), produced on 2026-12-31 with the same harness; load1 5.27
  to 12.04 during the runs.
- `first-frame-993.jsonl`: scroll height of the editor host on the first frame
  after the ProseMirror root connects and once the containment state has
  settled, on the bench-large note of the same two builds, produced on
  2026-12-31; the probe ran at load1 17.7 to 18.0, so its millisecond timings
  are load-affected and the heights are not.
- `native-wkwebview-release.json`: output of
  `scripts/benchmark-interactions.mjs --native` (`--runs 20`) on the
  `library-900` corpus, Desktop edition, release binary with the `native-smoke`
  feature, source `1fbd84f1`, macOS WKWebView on a Mac mini M4 (Mac16,10) with
  16 GB and macOS 27.3.1, produced on 2027-01-01. The binary was not stripped,
  because dyld of macOS 27 refuses the stripped macro libraries of the build.
  The output path in `command` has no folder. Load1 was 2.53 at the start and
  6.63 at the end, because a media service of the host was active.
