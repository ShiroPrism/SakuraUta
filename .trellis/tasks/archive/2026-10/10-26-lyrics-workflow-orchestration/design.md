# 歌词语法工作流：主 Skill 与双子 Skill 设计

## 1. Scope / Trigger

This task changes the external `make-skills` repository only. It creates a
user-facing SakuraUta workflow that coordinates two independently executable
subtasks:

1. translation through the unchanged `lyrics-translator` skill;
2. semantic grammar analysis in a distinct transcript.

Deterministic validation and finalization remain in the existing
`lyrics-grammar-sidecar` generator. The App remains a read-only consumer of
the final sibling JSON.

## 2. Why the Previous Shape Was Wrong

`skills/lyrics-grammar-sidecar/SKILL.md` currently contains the whole path:
translation instructions, freeze, isolation evidence, semantic-draft rules,
and finalization. A reader can therefore run it inline and never see a
separate translation or analysis agent. Putting two responsibilities in one
Skill file does not create two contexts, so the original requirement was not
met.

The old generator is still valuable and its scripts/schema/fixtures are the
authoritative deterministic layer. It should become an implementation detail
of the grammar subtask, not a second top-level workflow.

## 3. Ownership and Boundaries

| Layer | Owner | May read | May write | Must never do |
| --- | --- | --- | --- | --- |
| Main workflow | `sakurauta-lyrics-workflow` | user LRC path, target language, workdir | phase status/acceptance records only | translate or invent grammar inline |
| Translation subtask | `lyrics-translation-handoff` | source LRC, target language | accepted bilingual LRC + handoff manifest | edit source LRC or write grammar JSON |
| Grammar subtask | `lyrics-grammar-analysis` | source projection, frozen translation, draft contract | `semantic-draft.json` only | edit translation or write production JSON |
| Deterministic layer | existing `lyrics-grammar-sidecar/scripts` | projection, frozen files, draft, isolation proof | final `<song>.json`, validation report | perform language-specific analysis |
| SakuraUta App | out of scope | eventual sibling JSON | none | generate or rewrite sidecars |

The main workflow is an orchestration contract, not a third implementation of
translation or grammar.

## 4. Repository Layout

```text
skills/
  sakurauta-lyrics-workflow/
    SKILL.md
    references/
      harness-isolation.md
      phase-contract.md
    scripts/
      preflight.py
      check_phase.py
  lyrics-translation-handoff/
    SKILL.md
    references/
      handoff-contract.md
  lyrics-grammar-analysis/
    SKILL.md
    references/
      analysis-inputs.md
  lyrics-translator/              # unchanged
  lyrics-grammar-sidecar/         # retained deterministic generator
```

Why separate directories:

- a Skill is discoverable only by its own `SKILL.md` frontmatter;
- child Skills can be loaded or delegated without importing the main Skill;
- the old generator's scripts remain at one stable path, so fixtures and
  SakuraUta contract references do not move;
- no generated or duplicated validator copies are introduced.

## 5. Invocation Contract

The main Skill first resolves the available Harness, in this order:

1. **Native sub-agent**: use a genuinely new/non-forked sub-agent for each
   phase. The parent passes a self-contained task prompt containing the Skill
   path and phase inputs. The sub-agent gets its own transcript. Shared files
   are a handoff channel, not proof of context isolation.
2. **Independent CLI session**: if the user has explicitly chosen a supported
   CLI path, run a fresh session with an explicit prompt and record its
   transcript/session identity.
3. **No isolation**: stop with `isolation-unavailable`. Do not call
   `lyrics-translator` inline in the parent as a fallback and do not produce a
   formal sidecar.

The main Skill must never claim isolation merely because it read another
`SKILL.md`. It must record the method and child identity in
`workflow-status.json`.

### Translation phase

Input:

```text
{
  "lrcPath": "absolute local path",
  "targetLanguage": "BCP-47-like primary tag",
  "workdir": "<song>.grammar-work"
}
```

Output:

```text
workdir/
  source-projection.json
  accepted-translated.lrc
  translation-manifest.json
  translated.lrc
  translation-acceptance.json
```

The translation subtask invokes `lyrics-translator` as-is, then calls the
existing `verify_translation.py` to freeze the accepted file. The manifest
contains the projection hash and translation SHA-256. The main Skill checks
the manifest before allowing the grammar phase to begin.

### Grammar phase

Input:

```text
{
  "lrcPath": "...",
  "workdir": "...",
  "projectionPath": ".../source-projection.json",
  "frozenLrcPath": ".../translated.lrc",
  "draftContractPath": "skills/lyrics-grammar-sidecar/references/draft-contract.md"
}
```

Output:

```text
workdir/
  isolation-proof.json
  semantic-draft.json
  validation-report.json
```

The grammar subtask reads the frozen files and draft contract only. It writes
the draft and an isolation proof; it must not write the sibling production
JSON. The main Skill then invokes the deterministic finalizer.

## 6. Phase State Machine

```text
prepared
  -> translated
  -> frozen
  -> analyzing
  -> drafted
  -> validated
  -> finalized
```

Failure transitions:

```text
* -> failed
```

`workflow-status.json` is a small deterministic record:

```json
{
  "schema": "sakurauta.lyrics-workflow-status",
  "version": 1,
  "lrcPath": "Song.lrc",
  "phase": "frozen",
  "targetLanguage": "zh",
  "translationManifest": "translation-manifest.json",
  "isolationProof": null,
  "lastError": null
}
```

No model prose is stored in this file. The main Skill derives pass/fail from
the scripts and files, not from a self-report.

## 7. Isolation Semantics

- A Skill load changes instructions in the current context; it is not a new
  context.
- A native sub-agent may share the filesystem and repository. That is
  acceptable because phase handoffs are explicit files. The required
  separation is transcript separation plus frozen-input verification.
- A forked transcript is not accepted as independent analysis; it may contain
  the parent's translation reasoning.
- The child must receive only the job inputs and its Skill instructions. It
  must not receive the parent's hidden reasoning or an inline draft.
- The `isolation-proof.json` must use a real method and child ID. The existing
  `record_isolation.py` remains the deterministic recorder.

## 8. Deterministic Validation

Reuse, do not fork:

- JSON Schema and schema-subset validator in `lyrics-grammar-sidecar`;
- LRC parser and source projection functions in `sidecarlib.py`;
- translation handoff and freeze verification;
- source-language, label namespace, ID uniqueness, reference, Unicode range,
  and HTML-like text checks;
- atomic writes and conflicting-output protection.

New scripts only orchestrate and verify phase preconditions:

- `preflight.py`: reject non-LRC, missing target, symlinked workdir, existing
  conflicting manifests, and unavailable separate-context capability;
- `check_phase.py`: verify the phase marker against files and hashes, and
  refuse to advance when the translation changed.

No new grammar analyzer is allowed. Agent judgment owns semantic segmentation,
grammar explanations, relations, and meaning; scripts own structure and
evidence.

## 9. Skill Loading and Installation

The repository does not automatically install its `skills/` directory. A user
must point the Harness at the main `SKILL.md` or install/link the folder.
The child Skills are addressed by explicit relative paths in the main Skill
and passed to sub-agents. This avoids assuming that a Skill loader will
transitively load child instructions.

For a packaged or installed Harness, the same contract applies: resolve the
three Skill roots relative to `skills/`, and never embed a developer's
absolute path in committed files.

## 10. Compatibility and Risks

- Existing callers of `lyrics-grammar-sidecar` keep working; its deterministic
  scripts and fixtures stay in place.
- `lyrics-translator` is not edited.
- A shared workspace can let a child modify the LRC or frozen translation;
  the freeze check catches this and fails closed.
- A Harness without sub-agents/CLI sessions cannot satisfy the core isolation
  requirement; the workflow must reject rather than silently downgrade.
- The main Skill adds a small amount of orchestration prose. It must not
  become a second source of grammar rules.

## 11. Rollback

Revert the new Skill directories and README changes; existing generator files
and `lyrics-translator` are untouched, so old functionality remains
available. Do not delete the generator's fixtures as part of rollback.
