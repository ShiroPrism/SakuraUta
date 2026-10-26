# 自包含 Skill 收敛计划

1. [x] Move the v1 schema into `skills/lyrics-grammar-sidecar/schema/v1/`.
2. [x] Make `sidecarlib.py` resolve the schema only relative to the Skill.
3. [x] Remove `lyrics-translation-handoff` and `lyrics-grammar-analysis`.
4. [x] Remove the main Skill's state-machine scripts and duplicate references.
5. [x] Rewrite the main Skill as a concise orchestrator:
       translation child -> `lyrics-translator`; grammar child ->
       `lyrics-grammar-sidecar`; parent owns freeze/proof/finalize.
6. [x] Rewrite the sidecar Skill as the grammar child plus deterministic tools.
7. [x] Update README and all schema/draft links.
8. [x] Copy the three Skill directories to a temporary tree and run:
       `python lyrics-grammar-sidecar/scripts/selftest.py`.
9. [x] Run `git diff --exit-code -- skills/lyrics-translator`.
