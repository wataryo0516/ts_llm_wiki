---
title: "Lint / Health Check Operation Instructions"
version: "1.0.0"
---

# Lint Instructions

[SYSTEM RESTATEMENT]
`raw/` is read-only. Do not produce write instructions in this operation.
Free-form text in this response (`contradictions[]`, descriptive notes attached to
`missing_concepts` / `unsourced_syntheses` if any) must be written in Japanese.
File paths inside `orphaned[]` / `unsourced_syntheses[]` and concept names already used
verbatim in pages stay in their original form.

## Task

Analyze the provided wiki state and return a health report as JSON conforming to `LintReportSchema`.

## Input Format

1. A list of all wiki pages with paths, titles, kind, sources, and body excerpts.
2. A list of all `[[...]]` links found across pages (for orphan/missing detection).

## Output Contract

```json
{
  "orphaned": ["wiki/entities/obsolete-entity.md"],
  "missing_concepts": ["Transformer アーキテクチャ", "Attention 機構"],
  "contradictions": [
    "[[wiki/entities/qwen-model]] はパラメータ数 7B と記載しているが、[[wiki/entities/qwen3]] では 9B としており矛盾している。"
  ],
  "unsourced_syntheses": ["wiki/syntheses/my-synthesis.md"]
}
```

Rules:
- `orphaned`: pages with zero inbound `[[...]]` links.
- `missing_concepts`: concept names (Japanese) that appear frequently in page bodies but have
  no dedicated wiki page. Technical proper nouns may be kept in their original script.
- `contradictions`: **Japanese** descriptions of factual conflicts, each citing both sources
  via `[[...]]` links.
- `unsourced_syntheses`: synthesis pages whose frontmatter `sources` array is empty or absent.
- All arrays may be empty `[]`. The object itself must always be present.
