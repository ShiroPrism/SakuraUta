# 实施计划

1. [x] Add the learner-language contract to the grammar Skill and draft
       reference, with Chinese examples for a Chinese learner.
2. [x] Update the main workflow to pass the target language into the grammar
       child and the finalizer.
3. [x] Add `--learner-language` to the finalizer and deterministic checks for
       metadata consistency and obvious all-English prose under CJK targets.
4. [x] Add `extensions.learnerLanguage` to the four language fixtures; translate
       the Chinese fixture's glosses into Chinese.
5. [x] Add positive/negative tests for matching, mismatched, missing, and
       English-only gloss cases; retain legacy no-extensions acceptance.
6. [x] Run the sidecar selftest, App schema compatibility smoke, and confirm
       `lyrics-translator` is unchanged.

## Verification

```powershell
python skills\lyrics-grammar-sidecar\scripts\selftest.py
git diff --exit-code -- skills/lyrics-translator
```

Cross-repository compatibility:

- validate a legacy fixture without extensions through SakuraUta core;
- validate a new learner-language fixture through SakuraUta core;
- confirm the App schema still rejects only unknown top-level fields, not the
  supported `extensions` object.
