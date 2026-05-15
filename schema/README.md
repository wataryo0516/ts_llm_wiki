---
title: "Schema Directory README"
---

# schema/ — Change Impact Notes

This directory contains versioned LLM prompt schemas and page templates for `ts_llm_wiki`.

## Files

| File                          | Purpose                                             |
|-------------------------------|-----------------------------------------------------|
| `system.md`                   | Core system prompt: roles, boundaries, policies     |
| `ingest.md`                   | Instructions for the ingest operation               |
| `query.md`                    | Instructions for the query operation                |
| `lint.md`                     | Instructions for the lint/health-check operation    |
| `page-templates/entity.md`    | Template for entity wiki pages                      |
| `page-templates/concept.md`   | Template for concept wiki pages                     |
| `page-templates/synthesis.md` | Template for synthesis wiki pages                   |

## Hash tracking

`src/schema/loader.ts` computes a SHA-256 hash over all `.md` files in this directory
(sorted by relative path, alphabetically). This hash is logged as `schema_hash` on every
LLM operation in Phase 9 metrics. If you change any schema file, the hash changes and
previously logged operations become distinguishable in the metrics log.

## Change impact policy

- **Changing `system.md`**: re-test all Phase 7 (ingest) and Phase 8 (query, lint) golden tests.
- **Changing an operation schema** (`ingest.md`, `query.md`, `lint.md`): re-test the
  corresponding golden test suite and run an integration smoke test against the local llama server.
- **Changing a page template**: re-run `npm test` to verify contracts still pass; templates are
  used in prompt context only, not validated by zod.
- **Never delete a schema file** without updating `src/schema/loader.ts` and its tests.

## Version field

Each `.md` file's frontmatter carries a `version` field (semver string). Bump the patch version
for wording changes, minor for structural changes, major for changes that alter the output
contract format.
