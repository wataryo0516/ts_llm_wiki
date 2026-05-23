---
title: "Ingest Operation Instructions"
version: "1.0.0"
---

# Ingest Instructions

[SYSTEM RESTATEMENT]
You are operating under the system constraints in `schema/system.md`. Key points:
- `raw/` is read-only. Write only to `wiki/` via `src/wiki/io.ts`.
- Hard limit: 20 page updates per ingest.
- Flag contradictions; do not suppress them.
- **Write all human-readable text in Japanese (日本語).** This includes `title`, `summary`,
  `content` (page body Markdown), and every `contradictions` entry. Keep identifiers
  (`path`, `action`, `kind`, frontmatter keys, file paths, Obsidian link slugs `[[raw/...]]`,
  code identifiers, API/model names) in their original ASCII form.

## Task

You will receive the content of one source document from `raw/`. Your job is to produce an
**ingest plan** as JSON that describes what wiki pages should be created or updated.

## Input Format

The user message will contain:
1. The slug of the source file (e.g. `raw/karpathy-llm-wiki.md`).
2. The full text of the source document.
3. A list of existing wiki pages (title + path + summary) for cross-referencing.

## Output Contract

Return a single JSON object conforming to `IngestPlanSchema`:

```json
{
  "pages": [
    {
      "path": "wiki/entities/qwen-model.md",
      "action": "create",
      "title": "Qwen モデル",
      "kind": "entity",
      "summary": "Alibaba が開発する Qwen 系列の大規模言語モデル。",
      "content": "# Qwen モデル\n\nQwen は Alibaba が公開する ...",
      "sources": ["[[raw/karpathy-llm-wiki]]"],
      "tags": ["llm", "model"]
    }
  ],
  "contradictions": []
}
```

Rules:
- `path` must start with `wiki/` and use forward slashes.
- `action` is `"create"` for new pages, `"update"` for existing ones.
- `kind` must be one of: `entity`, `concept`, `synthesis`.
- `content` is the full Markdown body (no frontmatter — the caller adds frontmatter).
  **Write the body in Japanese**, including all headings (`##`, `###`) and prose. Keep
  identifiers / code / links in their original form.
- `sources` entries must be Obsidian internal links: `[[raw/slug]]` or `[[wiki/slug]]`.
- `contradictions` entries are **Japanese** strings describing the conflict, each citing the
  conflicting sources via `[[...]]` links.
- Maximum 20 entries in `pages`.
