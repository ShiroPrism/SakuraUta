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
        <p class="shrink-0 font-semibold">索引重建中</p>
        <span class="h-3 w-px shrink-0 bg-[var(--ok-divider)]" aria-hidden="true" />
        <p class="min-w-0 flex-1 truncate text-xs text-[var(--ok-text-secondary)]">
          {{ message || '后台正在更新索引，列表和播放器仍可使用' }}
        </p>
        <p class="shrink-0 text-[11px] tabular-nums text-[var(--ok-text-secondary)]">
          {{ processedSongs }} / {{ totalSongs || '?' }}
          <span v-if="failedSongs > 0" class="text-[var(--ok-danger)]">（失败 {{ failedSongs }}）</span>
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 索引重建中的顶部提示条（shell chrome）。
 *
 * 纯展示：可见性由调用方 `v-if="isRebuilding"` 控制，这里只渲染进度文案，
 * 不轮询、不订阅（重建状态见 useSettings）。
 */
defineProps<{
  message: string;
  processedSongs: number;
  totalSongs: number;
  failedSongs: number;
}>();
</script>
