# 歌词语法 Sidecar：验证实施计划

## Ordered Work

1. [x] Freeze fixture directory layout and expected result format.
2. [x] Add schema and reader unit fixtures.
3. [x] Add API status tests.
4. [x] Add renderer mapping/safety tests.
5. [x] Add translation regression baseline.
6. [x] Add manual quality sheets per language.
7. [x] Add end-to-end checklist.
8. [x] Run all validation commands and record results.

## Pass Criteria

- every structural failure has a red test;
- every expected product state is asserted;
- no test depends on a real user library path;
- no test-only production hook is introduced;
- manual quality review is recorded, not only discussed in chat.

## Failure Classification

| Failure | Owner |
| --- | --- |
| schema/contract | generator or reader |
| path/discovery | reader |
| stale/hash | reader |
| active-line mapping | UI |
| translation difference | generator |
| lyrics/playback regression | shared, return to design |

## Completion

All child tasks must be reviewable independently, and the parent task must
record the cross-child integration result before archival.
