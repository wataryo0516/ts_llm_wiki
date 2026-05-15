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

```markdown
# {Title}

{Opening statement of the synthesis conclusion.}

## Evidence

- [[wiki/entities/entity-a]] states ...
- [[wiki/entities/entity-b]] states ...

## Analysis

{Reasoning that connects the evidence to the conclusion.}

## Caveats

{Known gaps, contradictions, or confidence limitations.}

## Sources

- [[raw/source-1]]
- [[wiki/entities/entity-a]]
```
