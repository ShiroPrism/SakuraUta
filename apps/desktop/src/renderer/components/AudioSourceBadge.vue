<template>
  <!--
    外链音源徽标（ADR-0077）：仅当曲目音源为 YouTube 外链时渲染，次级文字徽标，
    与 `MediaKindBadge` 同形制（`--ok-surface-2` + 1px `--ok-border` + 次要文字色），
    不抢主操作，同时提供完整的 `title` / `aria-label` 说明，不单独依赖颜色传递信息。
  -->
  <span
    v-if="audioSource === 'youtube'"
    class="inline-flex shrink-0 items-center rounded-[4px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-1.5 py-[1px] text-[10px] leading-4 font-medium text-[var(--ok-text-secondary)]"
    title="YouTube 外链音源"
    aria-label="YouTube 外链音源"
    data-testid="youtube-source-badge"
    >YT</span
  >
</template>

<script setup lang="ts">
import type { SongAudioSourceKind } from '@okashi/core';

interface Props {
  audioSource?: SongAudioSourceKind;
}

defineProps<Props>();
</script>
