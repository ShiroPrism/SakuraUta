# Research: Paragraph reader overview/detail layout review

- Query: Why does the current 「段落解析」 view fail as a compact block overview, and what block-level overview/detail layout fits the established SakuraUta product system?
- Scope: mixed (provided Electron screenshot, renderer source, task artifacts, design system)
- Date: 2026-10-28

## Findings

### 1. Current reading order and hierarchy

The screenshot at `C:/Users/lovelive/AppData/Local/Temp/codex-clipboard-c1bae1b4-fd48-49f4-a3a8-40d60c96e719.png` shows the active fourth block occupying almost the entire right pane: block header, current cue, action buttons, eight source lines, and the whole `meaning`. There is no visible overview of the other blocks.

Source confirms that this is structural, not a one-off long sample:

- `GrammarBlockListPanel.vue:129-142` renders every learning block as a full `GrammarBlockSection` in one continuous stack.
- `GrammarBlockSection.vue:83-115` places the complete source-line group and complete `meaning` in every section by default.
- `GrammarBlockSection.vue:117-285` places all remaining grammar detail behind the per-section disclosure.
- `GrammarSidecarPanel.vue:52-62` wires the list directly to that all-blocks-at-once presentation.

The actual information order is therefore `metadata -> block 1 document -> block 2 document -> ...`, not `metadata -> block index -> one selected block`. Block number, time, and status are visually subordinate to lyrics and meaning. Nothing behaves as a bounded selectable row.

The other hierarchy failure is conflation of playback state, reading focus, and disclosure:

- Auto-follow targets an active block in the document stack (`GrammarBlockListPanel.vue:249-349`).
- The same section that is playback-active also contains all readable content and all details (`GrammarBlockSection.vue:2-8`, `83-285`).
- There is no dedicated block detail state, no explicit navigation into one block, and no back path.

This makes the user scan full documents while looking for a block, and makes a playback change capable of placing a document-sized active region in front of the reader.

### 2. Grouping, rhythm, and density

The current page height grows with the sum of every block's lyrics, meaning, and expanded details, rather than with the number of blocks. That is the wrong density model for an overview.

- Each block repeats the same full stack: header, source list, meaning, optional disclosure. The repeated structure has no compact first level.
- `GrammarBlockSection.vue:6` applies uniform `px-4 py-5` to a section containing both a 68-ish px header and potentially ten lyric lines plus a full paragraph. Header density and reading density are forced into the same container.
- `GrammarBlockSection.vue:83-108` gives every source line `py-1.5`, `space-y-1.5`, and `text-[15px]/leading-7`; `GrammarBlockSection.vue:110-115` adds another separated meaning group. Useful reading typography, but repeated for all blocks it becomes an explanation wall before the reader reaches block five.
- `GrammarBlockSection.vue:64-79` is the only progressive disclosure. Grammar details remain DOM-resident under `v-show` (`GrammarBlockSection.vue:117-120`) and can all be opened simultaneously. The disclosure prevents some initial height but does not create an overview level.
- Status cues are well specified with icon plus text, but they add another line above the body and further separate the block number from the scannable row.

The screenshot makes the density failure obvious: the active block's pale pink field is approximately 857 px wide inside a roughly 925 px pane and extends through most of the pane's height. Its background covers header, lyrics, and meaning as one region. This is far beyond the design-system role of `--ok-brand-subtle` as a selected/active wash and directly conflicts with `DESIGN.md`'s prohibition on large pink fields.

### 3. Overflow and containment root cause

There are two distinct issues, and they should not be conflated.

**Observed visual overflow is a containment bug.** The active background is applied to the entire `<section>` at `GrammarBlockSection.vue:2-8`. That section includes all source lines, the complete meaning, and the hidden details. The highlight therefore expands to the document length. It should be painted only on the bounded overview row, never on the detail reading surface.

**Horizontal overflow is a latent implementation risk, not visible in this screenshot.** The provided 1920x1030 capture has no horizontal scrollbar in the right pane. The risk appears when the proposed two-column reading area is implemented:

- CSS flex/grid children default to an automatic minimum size. `break-words` alone does not guarantee shrinkability for an unbroken Latin token, URL-like string, or long canonical identifier.
- `GrammarBlockSection.vue:49` makes the action group `shrink-0`; that is correct for controls but must coexist with a flexible, `min-w-0` main column.
- The right-panel host is `overflow-hidden` (`NowPlayingOverlay.vue:83-102`), so future overflow can appear as clipped text instead of a visible scrollbar.

The structural fix is not `overflow-x-hidden` on the reader. It is `minmax(0, 1fr)` tracks, `min-w-0` on every flexible grid/flex child, `overflow-wrap: anywhere` on user text, and fixed widths only for ordinal/time and compact actions.

### 4. Recommended overview row anatomy

`GrammarBlockListPanel.vue` should own a two-state navigation model: overview and detail. Keep `GrammarSidecarPanel.vue` as the owner of sidecar states and preview ownership; keep playback `activeBlockIds` independent from the selected detail block.

#### Overview

Use one compact, full-width native button per learning block. Do not place preview or disclosure buttons inside that button. The entire row navigates to detail; secondary actions live on the detail page. This avoids nested interactive elements and gives the overview one clear affordance.

Recommended row, about 68 px high, aligned with the existing 72 px list-row vocabulary without adding a second card system:

```text
第 4 段   追いかけるだけの                             当前段  >
          0:45–1:27 · 8 行 · 3 个语法点
```

- Leading fixed slot: `第 N 段` in 12 px semibold, `tabular-nums`; time range below in 11 px muted text.
- Main flexible slot: first real source line as a one-line title, `min-w-0`, 14 px medium, `line-clamp-1`. Full source remains in detail, so this preview may clamp.
- Meta line: actual time range, source-line count, and grammar-point count when available. Do not invent summaries or per-line translations.
- Trailing slot: text/icon cue such as `当前段` or `重叠` when applicable, then `ChevronRight`. These cues are not color-only.
- Row surface: transparent or `--ok-surface-1`; hover `--ok-surface-2`; 1 px bottom divider. Active row gets a contained `rounded-lg` `--ok-brand-subtle` background, 1 px `--ok-brand-muted` edge, and `aria-current="true"`. The highlight element is the row, not an ancestor containing body content.
- Final follow-up removed the metadata disclosure too: every metadata block becomes a separate low-weight
  `歌曲信息` navigation row. It remains outside the learning ordinals and has no preview action.
- The list remains the only vertical scroll surface. Auto-follow may minimally scroll an off-screen active row into view, but it must never open that row.

#### Detail page

Use a dedicated detail component/page. `GrammarBlockSection.vue` can become the detail body or be replaced by a focused detail component; it should no longer be repeated as an inline accordion.

```text
[← 返回段落]                                              [听本段]
第 4 段   0:45–1:27   当前段 · 重叠

原文                              整段意思
追いかけるだけの                  胸中激荡着……
二人じゃいられない
...

────────────────────────────────────────────
语法结构
...
语法说明
...
补充信息
...
```

- Header: explicit `ArrowLeft` plus `返回段落`; stable `h2` for `第 N 段`; time range in tabular numerals; current/overlap/preview cues as text plus icons; `听本段` as a secondary action. A compact sticky header is acceptable because it keeps the back path available through long details, but it must use `--ok-surface-1`, a 1 px divider, and a scroll-padding offset.
- Reading area: one side-by-side grid, not nested cards. Tracks must be `minmax(0, 1fr) minmax(0, 1fr)`. Left column is the full source group in `sourceOrder`; right column is the single complete `block.meaning` under `整段意思`. Both align at their top edge. The left column is lyrics only; no per-line translation, romaji, or click targets.
- Reading labels use the existing 11 px muted heading level. Source is 15–16 px with comfortable line height; meaning is 13–14 px secondary text. Neither gets fixed height, clamping, truncation, or an inner scrollbar.
- Below the reading area, render grammar labels/register, `语法结构`, `语法说明`, and `补充信息` in normal document flow. Omit empty sections. Each phrase/note/relation gets a heading or text block plus divider, never a dropdown or card.
- Remove `展开语法` / `收起语法`, `aria-expanded`, and `v-show` from the grammar-detail path. Metadata may remain a collapsed disclosure because it is not grammar detail.
- On entering detail, scroll to the top and focus the detail heading. On `返回段落`, restore the overview scroll position and focus the originating row. Changing song or analysis revision resets to overview.
- Playback active changes may update cues, but must not navigate into or out of detail. Overlapping active blocks remain all active in the overview, while the detail page still displays exactly the block the user chose.

### 5. Responsive and extreme-content behavior

- Use a container query on the grammar surface, not a viewport breakpoint. The pane is about half the window and can be narrow even on a wide monitor.
- At container width >= 640 px, show source and meaning side by side. Below 640 px, stack them in DOM order: source first, meaning second. At the app minimum window width of 900 px (`apps/desktop/src/main/windows/mainWindow.ts:37-40`), the right pane will normally take the stacked branch.
- The detail header action group may wrap below the heading. Back, time, and status must remain reachable at 900x700.
- Use `min-w-0` and `overflow-wrap: anywhere` for source, meaning, explanations, alternatives, and relation surfaces. Do not solve long values with hidden overflow.
- The overview title clamps to one line; all other detail text wraps fully. A ten-line block or very long meaning increases page height only, with one outer scroll surface.
- Long meta labels and action labels get stable slots or wrap; no absolutely positioned status text.
- Keep light and dark equivalent. Do not reuse the active wash as the detail-page background.

### 6. Exact verification assertions

#### Renderer, environment-independent

Add pure or static tests in `apps/desktop/tests/grammar-panel.test.mjs`:

1. `partitionGrammarBlocks` still yields stable ordinals and excludes metadata; `activeBlockIds` can contain multiple IDs and is unchanged by selecting a block.
2. `GrammarBlockListPanel` initializes `selectedBlockId` to `null`, renders one overview button per learning block, and shows no `meaning` body or grammar-detail body in overview.
3. Activating a row sets `selectedBlockId` to that block's stable `blockId`; activating `返回段落` clears it. Song or analysis revision clears it.
4. The row is a single `<button>` with `aria-current` for playback-active state; it contains no nested `<button>` for preview or disclosure.
5. The detail source contains `返回段落`, the full `v-for` source-line list, and `block.block.meaning`.
6. The detail template contains no `detailsExpanded`, `aria-expanded`, `展开语法`, `收起语法`, or `v-show` on grammar details.
7. The detail reading grid uses `minmax(0, 1fr)` tracks and has a container-query stacking branch at the chosen breakpoint. Flexible children include `min-w-0`; user text uses `break-words` or stronger wrapping.
8. The detail source/meaning have no `truncate`, `line-clamp`, `max-h-*`, or fixed-height class.
9. All Sidecar strings remain text bindings; `v-html` remains absent.
10. Metadata remains outside the learning ordinal list and preview ownership remains `grammar-block:${blockId}`.

#### Electron/CDP, real geometry

Run against the real Electron renderer, not just `build`, because `.vue` files are not typechecked. Use a fixture/song with at least eight learning blocks, one ten-line block, one long meaning, and metadata.

At 1920x1030 and at the 900x700 minimum window, in both themes:

1. Overview contains exactly the expected learning rows and one row per metadata block. Every row has `rect.width <= reader.contentRect.width + 1px` and `row.height` between 56 px and 80 px.
2. Inside the learning list, the active row is the only element painted with the active wash: its height is <= 80 px, it has `aria-current="true"`, and the visible text `当前段` exists. A full-block or full-pane `--ok-brand-subtle` field is a failure; the selected right-tab wash is outside this scope.
3. `reader.scrollWidth - reader.clientWidth <= 1`, `detail.scrollWidth - detail.clientWidth <= 1`, and no row/source/meaning child extends beyond its containing grid track by more than 1 px.
4. Overview has no grammar detail headings and no meaning body. All learning rows are visible or vertically scrollable within the single overview scroll surface; there is no horizontal scrollbar.
5. Clicking a row closes the overview, shows the matching `第 N 段`, and shows all grammar details without any `[aria-expanded]` grammar controls.
6. At wide container width, source and meaning bounding boxes have top edges within 4 px and do not overlap horizontally. At narrow width, the meaning block starts below the source block and both occupy the same column.
7. Only the outer detail surface has `overflow-y: auto|scroll`; source and meaning have no inner scroll and no truncation. `scrollHeight <= clientHeight + 1` for the meaning paragraph itself.
8. With a 500-character unbroken token injected into source, meaning, phrase explanation, and relation surface, every grammar surface still satisfies `scrollWidth <= clientWidth + 1`; nothing is clipped outside the pane.
9. Playback changes while overview is visible do not set `selectedBlockId` or open detail. Playback changes while detail is visible do not change the selected heading.
10. `返回段落` restores overview `scrollTop` within 2 px and returns focus to the originating row. Reopening the grammar tab starts at overview.
11. Keyboard `Tab` reaches back, preview, and row controls with the 2 px brand focus ring; `Enter`/`Space` operate them. Text selection does not activate a row.
12. Same existing checks remain: 1500 ms manual-scroll suppression, nearest minimal auto-follow, preview ownership, preview stop on tab close, multi-active overlapping blocks, and missing/unsupported/invalid/stale behavior.

## Files Found

- `apps/desktop/src/renderer/components/GrammarSidecarPanel.vue`: state branch, presentation projection, preview ownership, and list wiring.
- `apps/desktop/src/renderer/components/GrammarBlockListPanel.vue`: metadata disclosure, full-block stack, auto-follow, and manual-scroll suppression.
- `apps/desktop/src/renderer/components/GrammarBlockSection.vue`: full source/meaning section, active wash, and per-block grammar disclosure.
- `apps/desktop/src/renderer/components/NowPlayingOverlay.vue`: right-panel host, tabs, sizing, and grammar panel mount.
- `apps/desktop/src/renderer/utils/grammarPanel.ts`: stable block ordering, partition, metadata, overlap, and preview-range projection.
- `apps/desktop/tests/grammar-panel.test.mjs`: current static and projection assertions, including assertions that enforce the old inline disclosure model.
- `PRODUCT.md`, `DESIGN.md`: product register, restrained pink usage, surface ladder, typography, spacing, motion, and accessibility rules.
- `C:/Users/lovelive/AppData/Local/Temp/codex-clipboard-c1bae1b4-fd48-49f4-a3a8-40d60c96e719.png`: provided 1920x1030 light-theme screenshot.

## Related Specs

- `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`
- `.trellis/spec/frontend/component-guidelines.md`
- `.trellis/spec/frontend/quality-guidelines.md`
- `.trellis/spec/frontend/index.md`
- `.trellis/tasks/10-28-grammar-study-demand-driven-ux/prd.md`
- `.trellis/tasks/10-28-grammar-study-demand-driven-ux/design.md`
- `.trellis/tasks/10-28-grammar-study-demand-driven-ux/implement.md`

## External References

- No web sources were needed. This assessment uses the supplied screenshot, repository sources, and the Impeccable product-register/layout/spatial-design references already available in the session.

## Caveats / Not Found

- **Resolved during implementation:** PRD, design, implement plan, sidecar contract, change-log, and tests
  were all moved to the compact overview → dedicated detail model before code was accepted. The former
  inline-disclosure requirements noted during assessment no longer describe the product.
- The supplied screenshot shows no literal horizontal scrollbar. The large active region is an observed visual-containment failure; horizontal overflow is a preventive requirement for the new two-column detail and for extreme content.
- Only a light-theme screenshot was supplied. Dark-mode behavior is derived from `DESIGN.md` and still needs real Electron verification.
- The sample has no overlapping blocks. Multi-active overview behavior needs the existing synthetic fixture plus one real overlapping Sidecar if available.
- No existing grammar layout probe was found under `scripts/`; geometry assertions need a real Electron run or a new repeatable probe if they are kept as a long-lived regression asset.
