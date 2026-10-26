# 歌词语法工作流：实施计划

## Ordered Work

1. [x] Add `skills/sakurauta-lyrics-workflow/SKILL.md` with the phase state
       machine, Harness capability gate, child Skill paths, and explicit
       no-inline-fallback rule.
2. [x] Add `skills/lyrics-translation-handoff/SKILL.md` and a handoff
       reference. It must call the unchanged `lyrics-translator` and the
       existing freeze script, never write grammar JSON.
3. [x] Add `skills/lyrics-grammar-analysis/SKILL.md` and an inputs reference.
       It must inherit the existing draft contract and default to
       `semantic-draft.json` only.
4. [x] Add `scripts/preflight.py` and `scripts/check_phase.py` for
       deterministic phase preconditions and manifest/hash checks. Reuse
       `sidecarlib.py`; do not reimplement its validators.
5. [x] Add an environment-independent orchestration selftest using temporary
       LRC/projection/manifest/draft fixtures. Assert:
       non-LRC rejection; missing target; missing isolation proof; frozen
       translation tamper; phase advance only with matching hashes; child
       Skills are discoverable and contain the required no-write rules.
6. [x] Update `README.md` with the main Skill as the sole discovery entry,
       the two child Skill boundaries, invocation examples, and the
       no-subagent/no-CLI rejection behavior.
7. [x] Run the existing generator selftest and the new orchestration selftest.
       Verify `git diff --exit-code -- skills/lyrics-translator`.
8. [x] Run the cross-repository smoke against the previously generated
       SakuraUta fixtures and record exact commands/results.

## Validation Commands

```powershell
python skills\lyrics-grammar-sidecar\scripts\selftest.py
python skills\sakurauta-lyrics-workflow\scripts\selftest.py
git diff --exit-code -- skills/lyrics-translator
```

Optional cross-repository check:

```powershell
python skills\sakurauta-lyrics-workflow\scripts\selftest.py `
  --generator-dir ..\SakuraUta
```

The optional path must be a caller-provided argument, never a committed
absolute path.

## Review Gates

- The main Skill's instructions never say "translate inline" as a fallback.
- The translation child never writes a sidecar or final JSON.
- The grammar child never edits `translated.lrc` or the original LRC.
- The finalizer remains the only writer of the production sibling JSON.
- A missing or forked isolation proof fails before finalization.
- All temporary fixtures are removed; no real library path is embedded.

## Risk / Rollback Points

- If adding a new orchestration script requires copying `sidecarlib`, stop and
  import the existing library instead.
- If the existing generator's CLI changes are needed, prefer adding a thin
  wrapper in the new Skill over changing its behavior.
- If the sub-agent capability cannot be verified, leave the implementation
  fail-closed and document the missing capability; do not claim a successful
  end-to-end run.
