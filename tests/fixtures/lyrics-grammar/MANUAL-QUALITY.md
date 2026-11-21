# Lyrics Grammar Manual Quality Set

This review set is intentionally small. Structural validity is enforced by
`pnpm check:lyrics-grammar`; the scores below are advisory judgments about
teaching value and explanation restraint.

## Review Method

For each language, inspect `source.lrc`, `translated.lrc`, and `sidecar.json`.
Record the evidence for block and phrase boundaries, then score each axis from
1 (weak) to 5 (strong):

- block boundary: one coherent learning unit, not an arbitrary collection of lines;
- phrase boundary: the cited source range matches the named grammatical role;
- explanation correctness: claims are supported by the visible morphology/syntax;
- learner usefulness: the block explains a transferable pattern or meaningful ambiguity;
- over-explanation control: avoids repeating the translation or inventing unsupported nuance.

Every language row must cite at least one cross-line dependency, an ambiguous
subject or reference, and one intentionally uncertain note. A structural
failure is a blocker even when the prose score is high.

## ja-cross-line

Evidence:

- Block boundary: `b_sentence` covers the complete recollection from
  `君がくれた` through the final repeated `君がくれた`; `b_memory` intentionally
  overlaps only `今でも覚えている`.
- Phrase boundary: `p_promise` joins the relative clause with `小さな約束`;
  `p_remember` isolates the predicate carrying the continuative aspect.
- Cross-line dependency: `p_promise` spans source orders 0 and 1.
- Ambiguous reference: `u_subject` leaves the omitted subject unresolved.
- Intentionally uncertain note: the example prose does not claim a single
  translation for the unexpressed subject.

| Axis | Score | Note |
| --- | --- | --- |
| Block boundary | 5 | The full sentence and the aspect-focused sub-block are both defensible. |
| Phrase boundary | 5 | Relative clause and predicate are separated at natural syntactic seams. |
| Explanation correctness | 4 | The `ている` aspect explanation is standard; other readings are not overclaimed. |
| Learner usefulness | 5 | Demonstrates cross-line modification and continuing state. |
| Over-explanation control | 4 | Concise, though the repeated-line note could name the callback more explicitly. |

## ko-politeness

Evidence:

- Block boundary: the exchange block holds both utterances; `b_request_block`
  isolates the request for focused study.
- Phrase boundary: `p_meet` and `p_request` correspond to the two speech acts.
- Cross-line dependency: `r_tomorrow_request` resolves `그때` against `내일`.
- Ambiguous reference: `u_smile_subject` records that the smiler is omitted.
- Intentionally uncertain note: the uncertainty note offers both the expected
  addressee reading and a joint-smile reading.

| Axis | Score | Note |
| --- | --- | --- |
| Block boundary | 4 | Two blocks teaching the same exchange is useful, but the overlap is a deliberate choice worth reviewing. |
| Phrase boundary | 5 | Each sentence maps to one clear speech act. |
| Explanation correctness | 4 | The `해요` and `-아/어 줄래요?` descriptions are accurate and appropriately short. |
| Learner usefulness | 5 | Contrasts an invitation and a polite request in natural conversation. |
| Over-explanation control | 4 | The explicit register label adds value without restating the translation. |

## zh-conversational

Evidence:

- Block boundary: `b_reply` holds the exchange; `b_silence` isolates the turn.
- Phrase boundary: reported speech and the contrastive reply are separate clauses.
- Cross-line dependency: `r_contrast` links `我却` to the preceding promise.
- Ambiguous reference: `u_you_referent` leaves the addressee unspecified.
- Intentionally uncertain note: alternatives distinguish lover, friend, and a
  generic conversation partner without choosing one.

| Axis | Score | Note |
| --- | --- | --- |
| Block boundary | 4 | The contrast block is clear; the smaller sub-block is advisory rather than uniquely correct. |
| Phrase boundary | 5 | Reported speech versus speaker response is a useful seam. |
| Explanation correctness | 4 | `却` is correctly described as a contrastive adverb; no overclaim about the missing quote. |
| Learner usefulness | 5 | Shows how a conversational turn can be inferred without explicit quotation. |
| Over-explanation control | 4 | The prose is focused, with one optional note for the omitted subject. |

## en-enjambment

Evidence:

- Block boundary: `b_main` covers the complete suspended clause; `b_echo`
  foregrounds the line break that completes the object complement.
- Phrase boundary: `p_kept_open` spans both source lines.
- Cross-line dependency: `kept the door` is completed by `open`.
- Ambiguous reference: `u_echo` leaves open whether “echo” is literal or
  figurative.
- Intentionally uncertain note: the uncertainty row presents both readings
  without treating either as settled.

| Axis | Score | Note |
| --- | --- | --- |
| Block boundary | 5 | The block honors enjambment instead of flattening each display line into a sentence. |
| Phrase boundary | 5 | The cited range matches the complete object complement clause. |
| Explanation correctness | 5 | Syntactic description is precise and avoids unsupported semantic claims. |
| Learner usefulness | 5 | Makes a line-break effect explicit for a language learner. |
| Over-explanation control | 4 | A little more could be said about the metaphor, but restraint is preferable here. |

## Intentionally Uncovered / Advisory

- `same-timestamp-third-row` proves that only the first source row at a
  timestamp enters analysis; it is structural evidence, not a human quality
  exemplar.
- `unicode-duplicate` proves code-point ranges and repeated-text identity; it
  is not scored for teaching value.

The committed fixture set is intentionally concise so the manual review stays
actionable. Do not replace these records with a score captured only in chat.

## Recheck Requirement

When a sidecar changes block or phrase boundaries, re-run the structural gate
and update this sheet with the observable evidence. A sidecar prose-only edit
does not justify changing `lrcProjectionHash`; a timestamp-only edit now
re-anchors as `retimed`, while an unmatched source edit degrades to `partial` /
`unmatched`.
