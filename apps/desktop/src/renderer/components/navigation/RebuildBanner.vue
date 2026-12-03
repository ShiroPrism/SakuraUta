<template>
  <div
    class="pointer-events-none absolute inset-x-0 top-12 z-50 mx-auto w-[calc(100vw-2rem)] max-w-[420px]"
    role="status"
    aria-live="polite"
  >
    <div
      class="rounded-[10px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 text-[var(--ok-text-primary)] shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
    >
      <div class="flex min-w-0 items-center gap-2 whitespace-nowrap text-[13px]">
        <p class="shrink-0 font-semibold">{{ t('nav.rebuildTitle') }}</p>
        <span class="h-3 w-px shrink-0 bg-[var(--ok-divider)]" aria-hidden="true" />
        <p class="min-w-0 flex-1 truncate text-xs text-[var(--ok-text-secondary)]">
          {{ statusMessage }}
        </p>
        <p class="shrink-0 text-[11px] tabular-nums text-[var(--ok-text-secondary)]">
          {{ processedSongs }} / {{ totalSongs || '?' }}
          <span v-if="failedSongs > 0" class="text-[var(--ok-danger)]">{{
            t('nav.rebuildFailedCount', { count: failedSongs })
          }}</span>
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

/**
 * 索引重建中的顶部提示条（shell chrome）。
 *
 * 纯展示：可见性由调用方 `v-if="isRebuilding"` 控制，这里只渲染进度文案，
 * 不轮询、不订阅（重建状态见 useSettings）。
 */
const props = defineProps<{
  message: string;
  phase?: 'preparing' | 'indexing' | 'done' | 'failed' | 'cancelled';
  processedSongs: number;
  totalSongs: number;
  failedSongs: number;
}>();

const { t, te } = useI18n();

const statusMessage = computed(() => {
  if (props.phase && te(`backend.rebuildPhase.${props.phase}`)) {
    return t(`backend.rebuildPhase.${props.phase}`);
  }
  return props.message || t('nav.rebuildDefaultMessage');
});
</script>
