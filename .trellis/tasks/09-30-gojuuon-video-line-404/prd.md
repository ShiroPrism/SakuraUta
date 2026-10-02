# 五十音词面板点视频行：404 静默失败且误暂停音乐

## Goal

既有 bug（音量补偿任务规划中挖出，刻意不在那个任务里修）。两个独立缺陷叠加：A) useGojuuon.ts:156-169 走 apiClient.search(word) 无 mediaKind 过滤，视频行被渲染进五十音词面板；B) 更通用——useShadowReading.ts:230-233 先暂停主音频再设 src，而 :221-224 的 if(!url) return 守卫因 getSongAudioUrl 是模板字符串恒非空而永不触发，导致任何 404 都会静默暂停音乐。修 A 只挡住视频这一种触发源，B 需独立判据。

## Requirements

- TBD

## Acceptance Criteria

- [ ] TBD

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
