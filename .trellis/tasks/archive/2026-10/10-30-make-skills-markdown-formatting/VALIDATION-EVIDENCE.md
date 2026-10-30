# Markdown Formatting Validation

## Tooling

- `prettier.config.cjs` sets `proseWrap: "never"` and disables embedded
  language formatting.
- `package.json` provides `format:md` and `check:md`; Prettier is pinned as a
  dev dependency.
- `package-lock.json` was generated with npm.
- `.gitattributes` pins Markdown to LF.
- Root `AGENTS.md` contains the formatting rules; `CLAUDE.md` is exactly
  `@AGENTS.md`.

## Checks

- `npm run format:md`: 38 Markdown files processed; final run reported all
  unchanged.
- `npm run check:md`: passed.
- `git diff --check`: passed.
- `npm ci --dry-run --ignore-scripts`: passed.
- `git check-ignore` over all new config/docs files: no matches.
- Structural comparison against `HEAD`:
  - 26 existing Markdown files changed by formatting;
  - 0 frontmatter changes;
  - 65 balanced fenced blocks;
  - 12 JSON blocks parse after formatting;
  - 0 code-block semantic changes;
  - 0 prose/table/link semantic changes after structural normalization.

## Scope

Only Markdown and the new formatting/tooling files changed. No Skill workflow,
business logic, non-Markdown source, or resource path was modified.
