# Renderer Implementation

## Order

1. Adapt presentation types and occurrence expansion.
2. Compose block meaning and override precedence.
3. Add block-level shared summary.
4. Update Vue templates and renderer tests.
5. Run static gates and real Electron acceptance.

## Checklist

- [ ] Update presentation projection for v2.
- [ ] Add pure tests for occurrence grouping, override precedence, meaning composition, and shared summaries.
- [ ] Compute the summary once in `grammarPanel.ts`; templates only format the
      already-derived count and block IDs.
- [ ] Add overview/detail block-level cue.
- [ ] Preserve current-line, phrase active state, preview, overlap, focus/scroll, and layout behavior.
- [ ] Run `pnpm check:renderer`, typecheck, and desktop build.
- [ ] Run real Electron checks at both sizes and themes.

## Review Gate

No completion before a v2 ready sidecar renders the shared chorus correctly in
the real Electron product surface.
