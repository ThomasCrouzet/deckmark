# Search quality evaluation

This document defines how DeckMark measures local search. It covers issue #996.
Read it before you change a ranking, a tokenizer or the local index.

The evaluation runs on your machine. It downloads no model, starts no request
and collects no query from a user. The application does not import the corpus or
the command, so they add no byte to the startup bundle.

## Run the evaluation

```sh
npm run evaluate:search
npm run evaluate:search -- --against <git-revision> --json report.json
npx playwright test e2e/search-quality.spec.ts --project=chromium --workers=1 --retries=0
```

The first command measures the working tree. The second command also measures
the search modules of a Git revision on the same corpus. The latency rounds
alternate between the two versions in one process, so a slow period on the
machine affects both. Compare latency only inside one such report.

The browser test proves that the command describes the product. It restores the
corpus in the application, goes offline, builds the index with the button, and
compares each result list in the panel with the list from the command.

## Corpus

| Part | Path |
| --- | --- |
| Documents | `scripts/search-evaluation/corpus/{en,fr}/` |
| Queries and expected documents | `scripts/search-evaluation/queries.json` |
| Filler documents for larger sizes | `scripts/search-evaluation/filler.mjs` |
| Reports | `scripts/search-evaluation/reports/` |

The corpus has 62 documents: 44 notes with tags and properties, 6 slide decks,
6 code files and 6 JSON files. Each language has one half. Many subjects exist
in both languages, so a query must also reject the other language. The text was
written for this corpus. It holds no user document.

The 96 queries are known-answer queries, 48 for each language. The categories
are keyword, accent, case, stemming, typo, synonym, phrase, metadata, code, JSON
and slide. A query is in the `tune` or the `holdout` split. Use only the `tune`
split to select a parameter. The `holdout` split shows if the parameter also
helps queries that did not guide it.

The 500 and 2,000 document sizes add seeded filler notes about other subjects.
They measure noise and latency. They are not relevant to a query.

Each report has the SHA-256 digest of the documents and the queries. Two
reports are comparable only when the digests match. If you change the corpus,
publish a new baseline in the same commit.

## Engines

| Engine | Product surface |
| --- | --- |
| `exact-search` | Search in all files (`src/lib/search-core.ts`). The list follows the library order and has no rank. |
| `feature-hash-v1` | Local search index, default model (`src/lib/semantic-search.ts`). |
| `cooccurrence-v1` | Local search index, model trained on the local corpus. |
| `collection-filter` | Filter field of the table and board views (`src/lib/collection.ts`). Metadata queries only. |

## Figures

- P@1 and P@3: the part of the first 1 or 3 results that is relevant.
- Recall@10: the part of the expected documents in the first 10 results.
- MRR@10: the mean of 1 divided by the rank of the first expected document.
- p50 and p95: the time of one query with a warm cache, over all queries.
- `firstQuery` and `indexBuild` in the JSON report: one sample each. Read them
  as an indication only.

Most queries have one expected document. No ranking can reach more than 0.417 for
P@3 in English and 0.389 in French.

## Rule for a ranking or index change

A change is acceptable only when `--against` exits with 0. This is the rule:

1. The local index has a relevance gain in English and in French.
2. No P@1, P@3, Recall@10 or MRR@10 figure of an engine decreases at any corpus
   size, in a language or in a split.
3. No p95 latency increases by more than 10% or 0.2 ms, whichever is larger.
   This margin covers timer noise. It is not a budget to use.

Put one change in one commit, with its report in `reports/` and its before and
after figures in this document.

## Baseline

Report: `scripts/search-evaluation/reports/0-baseline.json`, source revision
`366bfa654e3b`, Node v22.24.0, Intel(R) Xeon(R) Processor @ 2.10GHz.

### 62 documents

| Engine | Language | P@1 | P@3 | Recall@10 | MRR@10 | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| exact-search | en | 0.479 | 0.215 | 0.479 | 0.479 | 0.111 | 0.207 |
| exact-search | fr | 0.417 | 0.174 | 0.417 | 0.417 | 0.111 | 0.207 |
| feature-hash-v1 | en | 0.521 | 0.271 | 0.833 | 0.615 | 0.418 | 0.588 |
| feature-hash-v1 | fr | 0.708 | 0.292 | 0.792 | 0.742 | 0.418 | 0.588 |
| cooccurrence-v1 | en | 0.417 | 0.201 | 0.521 | 0.456 | 0.259 | 0.369 |
| cooccurrence-v1 | fr | 0.375 | 0.201 | 0.628 | 0.467 | 0.259 | 0.369 |
| collection-filter | en | 0.833 | 0.556 | 1 | 0.889 | 0.005 | 0.007 |
| collection-filter | fr | 0.833 | 0.5 | 0.833 | 0.833 | 0.005 | 0.007 |

### 500 documents

| Engine | Language | P@1 | P@3 | Recall@10 | MRR@10 | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| exact-search | en | 0.479 | 0.215 | 0.479 | 0.479 | 1.017 | 1.484 |
| exact-search | fr | 0.417 | 0.174 | 0.417 | 0.417 | 1.017 | 1.484 |
| feature-hash-v1 | en | 0.458 | 0.222 | 0.656 | 0.52 | 7.309 | 8.394 |
| feature-hash-v1 | fr | 0.646 | 0.264 | 0.753 | 0.677 | 7.309 | 8.394 |
| cooccurrence-v1 | en | 0.313 | 0.167 | 0.479 | 0.363 | 4.391 | 5.356 |
| cooccurrence-v1 | fr | 0.208 | 0.153 | 0.448 | 0.295 | 4.391 | 5.356 |
| collection-filter | en | 0.833 | 0.556 | 1 | 0.889 | 0.01 | 0.017 |
| collection-filter | fr | 0.833 | 0.5 | 0.833 | 0.833 | 0.01 | 0.017 |

### 2,000 documents

| Engine | Language | P@1 | P@3 | Recall@10 | MRR@10 | p50 ms | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| exact-search | en | 0.479 | 0.215 | 0.479 | 0.479 | 4.12 | 4.985 |
| exact-search | fr | 0.417 | 0.174 | 0.417 | 0.417 | 4.12 | 4.985 |
| feature-hash-v1 | en | 0.458 | 0.215 | 0.615 | 0.508 | 31.011 | 36.625 |
| feature-hash-v1 | fr | 0.646 | 0.264 | 0.701 | 0.669 | 31.011 | 36.625 |
| cooccurrence-v1 | en | 0.271 | 0.146 | 0.417 | 0.329 | 18.415 | 21.795 |
| cooccurrence-v1 | fr | 0.208 | 0.139 | 0.406 | 0.286 | 18.415 | 21.795 |
| collection-filter | en | 0.833 | 0.556 | 1 | 0.889 | 0.034 | 0.068 |
| collection-filter | fr | 0.833 | 0.5 | 0.833 | 0.833 | 0.034 | 0.068 |

### Recall@10 / MRR@10 by category, 2,000 documents

| Category | Language | exact-search | feature-hash-v1 | cooccurrence-v1 | collection-filter |
| --- | --- | --- | --- | --- | --- |
| keyword | en | 0 / 0 | 1 / 1 | 0.75 / 0.625 | n/a |
| keyword | fr | 0 / 0 | 1 / 0.875 | 0.25 / 0.125 | n/a |
| accent | en | 0 / 0 | 0.417 / 0.278 | 0.167 / 0.083 | n/a |
| accent | fr | 0 / 0 | 0.333 / 0.333 | 0.5 / 0.354 | n/a |
| case | en | 1 / 1 | 1 / 1 | 0.75 / 0.5 | n/a |
| case | fr | 1 / 1 | 1 / 1 | 0.625 / 0.583 | n/a |
| stemming | en | 0 / 0 | 0.25 / 0.05 | 0 / 0 | n/a |
| stemming | fr | 0 / 0 | 1 / 1 | 0 / 0 | n/a |
| typo | en | 0 / 0 | 0.5 / 0.313 | 0.25 / 0.025 | n/a |
| typo | fr | 0 / 0 | 0.75 / 0.531 | 0.25 / 0.25 | n/a |
| synonym | en | 0 / 0 | 0 / 0 | 0 / 0 | n/a |
| synonym | fr | 0 / 0 | 0 / 0 | 0 / 0 | n/a |
| phrase | en | 1 / 1 | 0.5 / 0.5 | 0.75 / 0.75 | n/a |
| phrase | fr | 1 / 1 | 1 / 1 | 0.25 / 0.25 | n/a |
| metadata | en | 1 / 1 | 1 / 0.542 | 0.5 / 0.367 | 1 / 0.889 |
| metadata | fr | 0.833 / 0.833 | 0.778 / 0.75 | 0.833 / 0.472 | 0.833 / 0.833 |
| code | en | 0.75 / 0.75 | 1 / 1 | 1 / 0.875 | n/a |
| code | fr | 0.75 / 0.75 | 1 / 1 | 0.75 / 0.625 | n/a |
| json | en | 0.5 / 0.5 | 1 / 1 | 0.5 / 0.5 | n/a |
| json | fr | 0.5 / 0.5 | 1 / 1 | 0.75 / 0.362 | n/a |
| slide | en | 1 / 1 | 0 / 0 | 0 / 0 | n/a |
| slide | fr | 0.5 / 0.5 | 0 / 0 | 0 / 0 | n/a |

### What the baseline shows

- The local index does not contain slide decks. Each slide query has a recall of
  0 in both models.
- The local index loses documents with accents. The token bonus compares a query
  without accents with source text that keeps them.
- The co-occurrence model keeps 500 words. A query with only rare words has no
  vector in that model, so the result is empty or random.
- Exact search finds a phrase, but no typo, no other word form and no spelling
  without accents.
- No engine finds a synonym in a corpus of this size.

## Change 1: fold accents in the token bonus

The token bonus compared a query without accents with source text that kept its
accents. The bonus now compares two folded texts. The folded text of a chunk
stays in the chunk cache, so a query does not convert the source again.

Report: `scripts/search-evaluation/reports/1-fold-accents.json`, compared with `60309d1c7542`. The change rule passes.

| Documents | Engine | Language | P@1 | P@3 | Recall@10 | MRR@10 | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 62 | feature-hash-v1 | en | 0.521 > 0.583 | 0.271 > 0.299 | 0.833 > 0.854 | 0.615 > 0.664 | 0.535 > 0.489 |
| 62 | feature-hash-v1 | fr | 0.708 > 0.708 | 0.292 > 0.306 | 0.792 > 0.823 | 0.742 > 0.752 | 0.535 > 0.489 |
| 62 | cooccurrence-v1 | en | 0.417 > 0.521 | 0.201 > 0.229 | 0.521 > 0.583 | 0.456 > 0.546 | 0.372 > 0.33 |
| 62 | cooccurrence-v1 | fr | 0.375 > 0.479 | 0.201 > 0.257 | 0.628 > 0.719 | 0.467 > 0.576 | 0.372 > 0.33 |
| 500 | feature-hash-v1 | en | 0.458 > 0.521 | 0.222 > 0.25 | 0.656 > 0.688 | 0.52 > 0.57 | 8.73 > 8.555 |
| 500 | feature-hash-v1 | fr | 0.646 > 0.667 | 0.264 > 0.271 | 0.753 > 0.792 | 0.677 > 0.703 | 8.73 > 8.555 |
| 500 | cooccurrence-v1 | en | 0.313 > 0.375 | 0.167 > 0.208 | 0.479 > 0.583 | 0.363 > 0.441 | 4.897 > 4.817 |
| 500 | cooccurrence-v1 | fr | 0.208 > 0.313 | 0.153 > 0.194 | 0.448 > 0.563 | 0.295 > 0.406 | 4.897 > 4.817 |
| 2,000 | feature-hash-v1 | en | 0.458 > 0.5 | 0.215 > 0.236 | 0.615 > 0.656 | 0.508 > 0.545 | 39.14 > 36.773 |
| 2,000 | feature-hash-v1 | fr | 0.646 > 0.667 | 0.264 > 0.271 | 0.701 > 0.74 | 0.669 > 0.693 | 39.14 > 36.773 |
| 2,000 | cooccurrence-v1 | en | 0.271 > 0.375 | 0.146 > 0.188 | 0.417 > 0.51 | 0.329 > 0.426 | 24.136 > 23.778 |
| 2,000 | cooccurrence-v1 | fr | 0.208 > 0.313 | 0.139 > 0.181 | 0.406 > 0.5 | 0.286 > 0.391 | 24.136 > 23.778 |

## Change 2: index the text of slide decks

The index held notes and code only. It now also holds the text of slide decks,
without the layout metadata block. That block is JSON that the user did not
write, and it also holds the speaker notes. The index therefore does not find a
speaker note. Exact search still finds it.

The local index holds six more documents, so a query on the smallest size takes
about 0.1 ms longer. The limit of the change rule is 0.2 ms.

Report: `scripts/search-evaluation/reports/2-index-slides.json`, compared with `106cede139e4`. The change rule passes.

| Documents | Engine | Language | P@1 | P@3 | Recall@10 | MRR@10 | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 62 | feature-hash-v1 | en | 0.583 > 0.667 | 0.299 > 0.319 | 0.854 > 0.917 | 0.664 > 0.741 | 0.502 > 0.606 |
| 62 | feature-hash-v1 | fr | 0.708 > 0.792 | 0.306 > 0.326 | 0.823 > 0.906 | 0.752 > 0.83 | 0.502 > 0.606 |
| 62 | cooccurrence-v1 | en | 0.521 > 0.583 | 0.229 > 0.25 | 0.583 > 0.646 | 0.546 > 0.609 | 0.396 > 0.424 |
| 62 | cooccurrence-v1 | fr | 0.479 > 0.563 | 0.257 > 0.278 | 0.719 > 0.802 | 0.576 > 0.656 | 0.396 > 0.424 |
| 500 | feature-hash-v1 | en | 0.521 > 0.604 | 0.25 > 0.278 | 0.688 > 0.771 | 0.57 > 0.654 | 8.423 > 8.394 |
| 500 | feature-hash-v1 | fr | 0.667 > 0.75 | 0.271 > 0.299 | 0.792 > 0.854 | 0.703 > 0.784 | 8.423 > 8.394 |
| 500 | cooccurrence-v1 | en | 0.375 > 0.417 | 0.208 > 0.229 | 0.583 > 0.646 | 0.441 > 0.493 | 5.342 > 5.627 |
| 500 | cooccurrence-v1 | fr | 0.313 > 0.375 | 0.194 > 0.215 | 0.563 > 0.646 | 0.406 > 0.473 | 5.342 > 5.627 |
| 2,000 | feature-hash-v1 | en | 0.5 > 0.583 | 0.236 > 0.264 | 0.656 > 0.74 | 0.545 > 0.628 | 35.457 > 35.823 |
| 2,000 | feature-hash-v1 | fr | 0.667 > 0.75 | 0.271 > 0.299 | 0.74 > 0.823 | 0.693 > 0.776 | 35.457 > 35.823 |
| 2,000 | cooccurrence-v1 | en | 0.375 > 0.417 | 0.188 > 0.208 | 0.51 > 0.573 | 0.426 > 0.478 | 22.977 > 22.92 |
| 2,000 | cooccurrence-v1 | fr | 0.313 > 0.375 | 0.181 > 0.201 | 0.5 > 0.583 | 0.391 > 0.457 | 22.977 > 22.92 |

## Change 3: weight the token bonus by rarity

Each query token gave the same bonus of 0.05, so "the" or "de" counted as much
as the only useful word. The bonus is now 0.5 for a chunk that contains every
query token. Each token gets a part of it by its rarity in the searched chunks.
A query computes the rarity from the index rows, so stored rows stay valid.

The value 0.5 comes from the `tune` split. The values 0.05, 0.1, 0.2, 0.3, 0.5
and 1 were compared at 62 and 500 documents. From 0.5, the MRR@10 did not
increase in both languages.

Report: `scripts/search-evaluation/reports/3-rare-words.json`, compared with `121d2fb04f88`. The change rule passes.

| Documents | Engine | Language | P@1 | P@3 | Recall@10 | MRR@10 | p95 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 62 | feature-hash-v1 | en | 0.667 > 0.771 | 0.319 > 0.361 | 0.917 > 0.917 | 0.741 > 0.812 | 0.566 > 0.509 |
| 62 | feature-hash-v1 | fr | 0.792 > 0.854 | 0.326 > 0.354 | 0.906 > 0.917 | 0.83 > 0.874 | 0.566 > 0.509 |
| 62 | cooccurrence-v1 | en | 0.583 > 0.771 | 0.25 > 0.347 | 0.646 > 0.833 | 0.609 > 0.786 | 0.421 > 0.327 |
| 62 | cooccurrence-v1 | fr | 0.563 > 0.75 | 0.278 > 0.313 | 0.802 > 0.833 | 0.656 > 0.77 | 0.421 > 0.327 |
| 500 | feature-hash-v1 | en | 0.604 > 0.771 | 0.278 > 0.34 | 0.771 > 0.833 | 0.654 > 0.784 | 8.673 > 6.218 |
| 500 | feature-hash-v1 | fr | 0.75 > 0.833 | 0.299 > 0.333 | 0.854 > 0.885 | 0.784 > 0.851 | 8.673 > 6.218 |
| 500 | cooccurrence-v1 | en | 0.417 > 0.729 | 0.229 > 0.34 | 0.646 > 0.771 | 0.493 > 0.75 | 4.684 > 3.321 |
| 500 | cooccurrence-v1 | fr | 0.375 > 0.729 | 0.215 > 0.313 | 0.646 > 0.771 | 0.473 > 0.75 | 4.684 > 3.321 |
| 2,000 | feature-hash-v1 | en | 0.583 > 0.771 | 0.264 > 0.34 | 0.74 > 0.813 | 0.628 > 0.78 | 38.872 > 30.946 |
| 2,000 | feature-hash-v1 | fr | 0.75 > 0.833 | 0.299 > 0.333 | 0.823 > 0.875 | 0.776 > 0.846 | 38.872 > 30.946 |
| 2,000 | cooccurrence-v1 | en | 0.417 > 0.729 | 0.208 > 0.34 | 0.573 > 0.771 | 0.478 > 0.75 | 21.132 > 16.656 |
| 2,000 | cooccurrence-v1 | fr | 0.375 > 0.729 | 0.201 > 0.313 | 0.583 > 0.771 | 0.457 > 0.75 | 21.132 > 16.656 |

## Rejected candidates

These candidates were measured against change 3 at 62 and 500 documents. The
change rule rejected them, so the code does not contain them.

- Use an empty vector for a query without a word of the co-occurrence
  vocabulary. At 62 documents the Recall@10 decreased from 0.833 to 0.771 in
  English and from 0.833 to 0.792 in French.
- Compare the query tokens with the file path also. No relevance figure
  changed, and the p95 latency increased at 62 documents.

## Open limits

- No engine finds a synonym that the corpus does not hold beside the query word.
- The local index does not hold speaker notes.
- Exact search needs the accents of the source, because replacement uses the
  same literal rule. The filter of the table and board views also needs them.
- The latency figures come from Node on one machine. They do not describe a
  browser on a phone.
