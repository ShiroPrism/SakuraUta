# 学习文案语言设计

## Contract

The workflow target language is one value shared by both phases:

```json
{
  "extensions": {
    "learnerLanguage": "zh-CN"
  }
}
```

`extensions` already exists in Sidecar v1, so this remains compatible with
SakuraUta's current schema and reader. No App change is needed.

## Field Policy

Human-readable fields must use the learner language:

- `meaning`, `gloss`, `explanation`, `message`, `notes`, `alternatives`;
- optional label `display`.

Stable machine identifiers may remain English:

- IDs;
- `role`;
- `register`;
- `relation.type`;
- label namespace/key.

The analyzer must not satisfy a free-text field by copying only a machine
identifier. Explanations need actual learner-language prose.

## Determinism Boundary

The scripts cannot prove semantic translation quality. They can deterministically
check:

1. `extensions.learnerLanguage` is present on newly finalized drafts;
2. it matches the workflow language supplied to the finalizer;
3. free-text fields are non-empty;
4. for CJK learner languages, a field that is entirely ASCII/Latin prose with
   no CJK characters is rejected unless it is a machine identifier or source
   token.

This heuristic is intentionally conservative: it catches the observed English
gloss drift without embedding a language detector. Proper nouns and source
surface forms may legitimately remain Latin; fields with mixed CJK prose pass.

## Compatibility

- Old files without `extensions.learnerLanguage` remain readable.
- New generation requires the field; this is enforced by the Skill finalizer,
  not by changing the App's v1 schema.
- Existing sidecars are never silently rewritten.

## Failure UX

The error must name the field and expected language, e.g.:

```text
ERROR [learner_language_mismatch] $.extensions.learnerLanguage
```

or:

```text
ERROR [learner_text_not_in_target_language] $.phrases[3].gloss
```

The draft is preserved for a fresh analysis retry.
