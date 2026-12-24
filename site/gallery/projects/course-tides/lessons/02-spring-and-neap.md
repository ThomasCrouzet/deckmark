# Spring and neap tides

**Goal:** predict when the difference between high and low water is large.

The Sun also raises tides. Its effect is a little less than half of the effect of the
Moon. The two effects add up at a [[../glossary#spring-tide|spring tide]] and work against each
other at a [[../glossary#neap-tide|neap tide]].

| Moon phase | Position of Sun and Moon | Tide | Range |
| --- | --- | --- | --- |
| New moon, full moon | On one line with the Earth | [Spring tide](../glossary.md#spring-tide) | Large |
| First and last quarter | At a right angle | [Neap tide](../glossary.md#neap-tide) | Small |

The change from one spring tide to the next takes about 14.8 days.

```mermaid
flowchart LR
  A[New moon] --> B[Spring tide]
  B --> C[First quarter]
  C --> D[Neap tide]
  D --> E[Full moon]
  E --> F[Spring tide]
```

Go back to [What moves the water](01-what-moves-the-water.md) or try the
[exercises](../exercises.md).
