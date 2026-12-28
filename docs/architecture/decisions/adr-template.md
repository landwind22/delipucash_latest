# MADR 4.0 Template

Use this template for architecturally significant decisions in DelipuCash. Save each record as `NNNN-kebab-case-title.md` in `docs/architecture/decisions/` and register it in [README.md](README.md).

```markdown
---
status: proposed
date: YYYY-MM-DD
decision-makers:
  - Engineering team
consulted: []
informed: []
---

# ADR-NNNN: Short Noun-Phrase Title

## Context and Problem Statement

Describe the architectural context, constraints, and problem motivating this decision in 2–4 concise sentences.

## Decision Drivers

* [Driver 1 — e.g., operational simplicity on serverless infrastructure]
* [Driver 2 — e.g., financial atomicity or security boundary]

## Considered Options

* [Option 1]
* [Option 2]
* [Option 3]

## Decision Outcome

Chosen option: "[Option X]", because [primary justification tied to decision drivers].

### Pros and Cons of the Options

#### [Option 1]

* Good, because [...]
* Bad, because [...]

#### [Option 2]

* Good, because [...]
* Bad, because [...]

## Consequences

* Good, because [...]
* Bad, because [...]
* Neutral, because [...]

## Confirmation

List concrete automated tests, CI checks, or runtime probes that confirm this decision remains honored.

## More Information

Link related ADRs, PRs, commit SHAs, workflows, or docs (no volatile prose).
```

## Status Values

`proposed` | `accepted` | `rejected` | `deprecated` | `superseded by ADR-NNNN`

Once a record is `accepted`, treat it as immutable history: supersede it with a new ADR rather than rewriting prior rationales.
