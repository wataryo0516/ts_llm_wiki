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

```markdown
# {Title}

{Definition of the concept in plain language.}

## How It Works

{Explanation of the mechanism or principle.}

## Examples

- [[wiki/entities/example-entity]] uses this concept via ...

## See Also

- [[wiki/concepts/related-concept]]
```
