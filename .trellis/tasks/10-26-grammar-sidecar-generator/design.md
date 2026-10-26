# 歌词语法 Sidecar：生成器设计

## Pipeline

```text
source.lrc
   │
   ├─ lyrics-translator (black box)
   │     ├─ translation file accepted
   │     └─ translation frozen
   │
   └─ grammar-analysis subagent (fresh context)
         ├─ reads source projection + frozen translation
         ├─ produces semantic-draft.json
         └─ never writes translation or final sidecar

deterministic finalizer
   ├─ schema validation
   ├─ source/projection checks
   ├─ Unicode span checks
   ├─ cross-reference checks
   ├─ normalize
   └─ atomic sidecar write
```

## Translation Boundary

`lyrics-translator` is treated as a black box with its existing contract:

- one source line produces at most one inserted translation line;
- original metadata, timestamps and source order are preserved;
- semantic chunking remains internal to translation;
- no translation content is copied into the sidecar.

Do not modify its `SKILL.md`, `reference/common.md`, language profiles, or scripts.

## Execution Isolation

Formal generation requires one of:

1. a native subagent with a non-forked transcript;
2. a separate `codex exec` session;
3. another documented harness that provides a separate transcript.

If none is available, stop with an explicit unsupported result. Do not run both phases inline and label the result final.

Isolation scope:

- context/transcript isolation: required;
- filesystem isolation: best effort;
- translation freeze + hash check: mandatory.

## Generator Workspace

```text
<song>.grammar-work/
  source-projection.json
  translated.lrc
  translation-manifest.json
  semantic-draft.json
  analysis.json
  validation-report.json
```

The work directory is temporary and must not be placed in a product output directory
or committed alongside the song. The final sidecar is the only production artifact.

## Final Sidecar

- UTF-8, JSON, deterministic key ordering optional but recommended;
- schema version is required;
- no absolute paths;
- no HTML;
- no per-line translation;
- created exclusively by the finalizer.

## Failure Rules

| Failure | Required behavior |
| --- | --- |
| translation changed after freeze | fail, never regenerate silently |
| source changed during analysis | fail with stale |
| schema invalid | fail and preserve draft |
| cross-reference invalid | fail and preserve draft |
| existing sidecar differs | do not overwrite without explicit `--replace` |
| no isolated execution | stop before generating a formal sidecar |

## Compatibility with SakuraUta

The generator must be able to run without SakuraUta:

- it may read a user-specified LRC path;
- it must not require the index database;
- it must not require `window.okashi`;
- it must not import desktop code.
