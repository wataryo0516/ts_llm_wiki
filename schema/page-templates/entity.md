---
title: "Entity Page Template"
version: "1.0.0"
---

# Entity Page Template

Use this structure when creating a new entity page. Entities are concrete named things:
models, tools, people, organizations, datasets.

## Frontmatter fields

| Field   | Required | Notes                                        |
|---------|----------|----------------------------------------------|
| title   | yes      | Human-readable name of the entity            |
| kind    | yes      | Always `entity`                              |
| created | yes      | ISO date YYYY-MM-DD (set by caller)          |
| updated | yes      | ISO date YYYY-MM-DD (set by caller)          |
| sources | yes      | Array of `[[raw/slug]]` or `[[wiki/slug]]`   |
| tags    | no       | Array of lowercase strings                   |
| summary | yes      | One sentence (≤ 120 chars) for index listing |

## Body structure

The body must be written in Japanese. Use the following Japanese headings verbatim.
Identifiers, code, model/API names, and Obsidian link slugs are kept in their original form.

```markdown
# {タイトル}

{このエンティティが何であるかを 1 段落で説明する。}

## 主な特性

- **項目名**: 値

## 関連

- [[wiki/entities/related-entity]] と関連する
- [[wiki/concepts/relevant-concept]] から派生する

## 出典

- [[raw/source-slug]]
```
