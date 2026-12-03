<template>
  <!--
    外链音源徽标（ADR-0077 / ADR-0080）：仅当曲目为外链音源时渲染次级文字徽标，
    与 `MediaKindBadge` 同形制（`--ok-surface-2` + 1px `--ok-border` + 次要文字色），
    不抢主操作，同时提供完整的 `title` / `aria-label` 说明，不单独依赖颜色传递信息。
  -->
  <span
    v-if="badge"
    class="inline-flex shrink-0 items-center rounded-[4px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-1.5 py-[1px] text-[10px] leading-4 font-medium text-[var(--ok-text-secondary)]"
    :title="badge.title"
    :aria-label="badge.title"
    :data-testid="badge.testId"
    >{{ badge.label }}</span
  >
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { SongAudioSourceKind } from '@okashi/core';

interface Props {
  audioSource?: SongAudioSourceKind;
}

const props = defineProps<Props>();
const { t } = useI18n();

const badge = computed(() => {
  switch (props.audioSource) {
    case 'youtube':
      return {
        label: t('common.audioSource.youtubeLabel'),
        title: t('common.audioSource.youtubeTitle'),
        testId: 'youtube-source-badge'
      };
    case 'netease':
      return {
        label: t('common.audioSource.neteaseLabel'),
        title: t('common.audioSource.neteaseTitle'),
        testId: 'netease-source-badge'
      };
    case 'external':
      return {
        label: t('common.audioSource.externalLabel'),
        title: t('common.audioSource.externalTitle'),
        testId: 'multi-external-source-badge'
      };
    default:
      return null;
  }
});
</script>
