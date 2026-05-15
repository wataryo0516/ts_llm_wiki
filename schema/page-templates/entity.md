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

```markdown
# {Title}

{One-paragraph description of what this entity is.}

## Key Properties

- **Property**: value

## Relationships

- Related to [[wiki/entities/related-entity]]
- Derived from [[wiki/concepts/relevant-concept]]

## Sources

- [[raw/source-slug]]
```
