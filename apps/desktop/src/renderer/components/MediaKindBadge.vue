<template>
  <!--
    媒体类型徽标（ADR-0027 / U1）：**文字**徽标。
    - 文案是领域术语（「音频」/「视频」），不得写成 audio / video，也不得做成图标-only
      —— 状态线索不能只靠视觉或颜色（DESIGN.md 无障碍约束）。
    - 颜色 / 边框 / 字重按媒体类型区分：音频 `#4060ef`、视频 `#a74eff`、700；
      背景仍是 `--ok-surface-2`，每个视图只允许一个品牌填充主操作，徽标不是它。
    - 不新增 token、不加渐变/发光/彩色阴影。
  -->
  <span
    class="inline-flex shrink-0 items-center rounded-[4px] border bg-[var(--ok-surface-2)] px-1.5 py-[1px] text-[10px] leading-4 font-bold"
    :style="toneStyle"
    :title="label"
    :aria-label="label"
    data-testid="media-kind-badge"
    >{{ label }}</span
  >
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { MediaKind } from '@okashi/core';

interface Props {
  mediaKind: MediaKind;
}

const props = defineProps<Props>();
const { t } = useI18n();

const toneStyle = computed(() => {
  const color = props.mediaKind === 'video' ? '#a74eff' : '#4060ef';
  return { color, borderColor: color };
});

const label = computed(() => (props.mediaKind === 'video' ? t('common.mediaKind.video') : t('common.mediaKind.audio')));
</script>
