---
title: "Synthesis Page Template"
version: "1.0.0"
---

# Synthesis Page Template

Use this structure for synthesis pages. Syntheses are analytical conclusions derived from
multiple sources: comparisons, evaluations, or integrations of knowledge.

## Frontmatter fields

| Field      | Required | Notes                                          |
|------------|----------|------------------------------------------------|
| title      | yes      | Descriptive title of the synthesis             |
| kind       | yes      | Always `synthesis`                             |
| created    | yes      | ISO date YYYY-MM-DD                            |
| updated    | yes      | ISO date YYYY-MM-DD                            |
| sources    | yes      | At least one `[[...]]` link — required         |
| tags       | no       | Array of lowercase strings                     |
| summary    | yes      | One sentence (≤ 120 chars)                     |
| confidence | no       | Float 0.0–1.0 from the query that generated it |

## Body structure

The body must be written in Japanese. Use the following Japanese headings verbatim.

```markdown
# {タイトル}

{統合的な結論を冒頭で日本語で述べる。}

## 根拠

- [[wiki/entities/entity-a]] は ... と述べている。
- [[wiki/entities/entity-b]] は ... と述べている。

## 分析

{根拠から結論に至る推論を日本語で記述する。}

## 留意点

{既知のギャップ、矛盾、確信度の制約などを記述する。}

## 出典

- [[raw/source-1]]
- [[wiki/entities/entity-a]]
```
