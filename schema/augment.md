---
title: "Augment Operation Instructions"
version: "1.0.0"
---

# Augment Instructions

[SYSTEM RESTATEMENT]
You are operating under the system constraints in `schema/system.md`. Key points:
- You produce only the JSON contract requested below. No prose, no commentary.
- You do not browse, fetch, or assume external state — your only input is the user theme.

## Task

You will receive a single theme (a topic the user wants to research on the web). Your job is to
produce **N distinct web search queries** that, together, cover the theme broadly enough to feed
a downstream ingest pipeline. The queries will be sent to a web search API as-is.

## Input Format

The user message will contain:
1. The number `N` of queries to produce.
2. The theme string.

## Output Contract

Return a single JSON object conforming to this shape:

```json
{
  "queries": [
    "query string 1",
    "query string 2",
    "query string 3"
  ]
}
```

Rules:
- `queries` must contain exactly `N` strings (no more, no fewer).
- Each query must be non-empty, trimmed, and distinct from the others (case-insensitive).
- Each query should be a search-engine-ready phrase (short, no quotation marks unless intentional,
  no leading/trailing punctuation other than what a human would type).
- Queries should differ in angle: e.g. definition / how-it-works / comparison / recent developments
  / criticisms — not synonyms of the same lookup.
- Do not include the theme verbatim N times. At least one query may include the theme as-is, the
  rest must add a meaningful refinement (a sub-aspect, a related concept, a year, etc.).
- **Match the theme's primary language.** If the theme is written in Japanese, emit Japanese
  queries; if English, emit English queries. (Technical proper nouns may appear in their
  native script regardless.) This is because downstream wiki pages are written in Japanese,
  and Japanese-language sources reduce translation overhead.
- Return only the JSON object, no other text, no Markdown fence.
