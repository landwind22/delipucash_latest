---
status: accepted
date: 2026-12-28
decision-makers:
  - Engineering team
consulted: []
informed: []
---

# ADR-0006: Docs-as-Code Organization with Diátaxis and MADR 4.0

## Context and Problem Statement

Over rapid feature iteration, repository documentation drifted from the live codebase: `docs/architecture/decisions/` held only a single template with an inline example, stack docs still cited Express 4, Prisma 7.4, Supabase, Bun backend tests, and 14 migrations, and deployment guides gave contradictory instructions. Future contributors and operators need verifiable, traceable documentation maintained alongside code.

## Decision Drivers

* Clear separation of user-facing learning guides, operational how-tos, factual reference specs, and architectural rationale
* Immutable, PR-reviewed records of significant technical decisions linked to enforcing tests
* Automated consistency checks preventing broken relative links and stale stack claims
* Low friction co-located with source code in Git

## Considered Options

* External wiki (Notion/Confluence) separated from Git history
* Flat markdown docs with ad-hoc templates and manual upkeep
* Docs-as-code in `docs/` organized by Diátaxis quadrants, MADR 4.0 ADRs with `Confirmation` fitness functions, dated `docs/changelog.md` audit entries, and automated link/MADR verification

## Decision Outcome

Chosen option: "Docs-as-code in `docs/` organized by Diátaxis quadrants, MADR 4.0 ADRs with `Confirmation` fitness functions, dated `docs/changelog.md` audit entries, and automated link/MADR verification", because keeping decisions and documentation in pull requests keeps rationale synchronized with code and enables automated verification.

### Pros and Cons of the Options

#### External wiki

* Good, because rich WYSIWYG editing for non-engineers.
* Bad, because drifts immediately from branches, PR reviews, and commit SHAs.

#### Flat ad-hoc markdown

* Good, because zero upfront taxonomy.
* Bad, because mixes tutorials, how-to tasks, stale references, and unindexed decisions until readers stop trusting the docs.

#### Diátaxis + MADR 4.0 docs-as-code

* Good, because [docs/README.md](../../README.md) indexes content cleanly across **Tutorials**, **How-To Guides**, **Reference**, and **Explanation**.
* Good, because every accepted ADR records YAML metadata, options/trade-offs, and automated confirmation checks.
* Bad, because PR authors must update affected docs, changelog entries, or superseding ADRs alongside architectural changes.

## Consequences

* Good, because historical choices remain auditable via immutable `0001`–`NNNN` files rather than buried in chat logs or stale comments.
* Good, because automated link, MADR frontmatter/heading, and stale-string checks catch drift before merge.
* Bad, because slight PR overhead when making architectural changes.
* Neutral, because `docs/privacy.html` and `docs/terms.html` remain static legal assets outside Diátaxis markdown indexing.

## Confirmation

* PR reviews verify: zero broken relative markdown links across touched docs; valid YAML frontmatter + all seven MADR 4.0 headings across `docs/architecture/decisions/0*.md`; every ADR linked from [README.md](README.md); and accuracy of versions/commands against `package.json`, `tsconfig.json`, and workflow files.
* PR reviews check that architectural changes add or supersede an ADR and update [changelog.md](../../changelog.md).

## More Information

* ADR standards: MADR 4.0 and Diátaxis documentation taxonomy.
* See [ADR Index](README.md), [ADR Template](adr-template.md), [Contributing Guide](../../contributing/README.md), and [Change & Audit Log](../../changelog.md).
