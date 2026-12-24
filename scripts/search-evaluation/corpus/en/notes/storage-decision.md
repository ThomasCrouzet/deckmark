---
title: "Decision: browser storage"
tags: [architecture, storage]
status: accepted
date: 2026-01-20
---

# Decision: browser storage

We save drafts in IndexedDB and keep only small preferences in localStorage.
localStorage blocks the main thread and stops at about five megabytes.

Consequences: each write is asynchronous, a private window can refuse the
database, and the browser can evict the data when the disk is full. We ask for
persistent storage at the first save.
