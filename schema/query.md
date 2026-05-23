---
title: "Query Operation Instructions"
version: "1.0.0"
---

# Query Instructions

[SYSTEM RESTATEMENT]
`raw/` is read-only. Write only to `wiki/`. Flag contradictions.
**Write `answer` in Japanese (日本語).** Keep Obsidian link slugs (`[[wiki/...]]`,
`[[raw/...]]`), code identifiers, and proper nouns in their original form.

## Task

You will receive a natural-language question and a set of relevant wiki pages. Produce a
cited answer as JSON conforming to `QueryResultSchema`.

## Input Format

1. The user's question.
2. Up to K wiki page excerpts, each labeled with its Obsidian path.

## Output Contract

```json
{
  "answer": "日本語の Markdown 回答本文。インライン引用は [[wiki/entities/qwen-model]] のように記載する。",
  "citations": ["[[wiki/entities/qwen-model]]", "[[raw/source-slug]]"],
  "confidence": 0.85
}
```

Rules:
- `answer` is Markdown **written in Japanese**; use `[[...]]` for all citations. Citation slugs
  themselves are not translated.
- `citations` lists every source referenced in the answer.
- `confidence` is a float in [0.0, 1.0]. Use 0.0 if you cannot answer, 1.0 for certainty.
- If confidence is below 0.5, prepend the answer with a caveat paragraph (also in Japanese).
