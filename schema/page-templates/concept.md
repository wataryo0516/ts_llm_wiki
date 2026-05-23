---
title: "Concept Page Template"
version: "1.0.0"
---

# Concept Page Template

Use this structure when creating a new concept page. Concepts are abstract ideas, techniques,
or principles: algorithms, methodologies, theoretical constructs.

## Frontmatter fields

| Field   | Required | Notes                              |
|---------|----------|------------------------------------|
| title   | yes      | Name of the concept                |
| kind    | yes      | Always `concept`                   |
| created | yes      | ISO date YYYY-MM-DD                |
| updated | yes      | ISO date YYYY-MM-DD                |
| sources | no       | Array of Obsidian links            |
| tags    | no       | Array of lowercase strings         |
| summary | yes      | One sentence (≤ 120 chars)         |

## Body structure

The body must be written in Japanese. Use the following Japanese headings verbatim.

```markdown
# {タイトル}

{この概念をわかりやすい日本語で定義する。}

## 仕組み

{メカニズムや原理を説明する。}

## 具体例

- [[wiki/entities/example-entity]] はこの概念を ... の形で利用している。

## 関連項目

- [[wiki/concepts/related-concept]]
```
