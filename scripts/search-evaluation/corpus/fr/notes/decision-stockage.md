---
title: "Décision : stockage du navigateur"
tags: [architecture, stockage]
status: acceptée
date: 2026-01-21
---

# Décision : stockage du navigateur

Les brouillons vont dans IndexedDB. localStorage garde seulement les petites
préférences, car il bloque le fil principal et s'arrête vers cinq mégaoctets.

Conséquences : chaque écriture est asynchrone, une fenêtre privée peut refuser
la base, et le navigateur peut effacer les données quand le disque est plein.
Nous demandons un stockage persistant au premier enregistrement.
