<template>
  <div class="pointer-events-none absolute left-4 right-4 top-12 z-50">
    <div
      class="rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-rebuild-card)] px-4 py-3 text-[var(--ok-text-primary)] shadow-[0_18px_34px_rgba(0,0,0,0.36)] backdrop-blur-sm"
    >
      <div class="flex items-center gap-3 text-sm">
        <p class="font-semibold">索引重建中</p>
        <p class="min-w-0 truncate text-[var(--ok-text-secondary)]">
          {{ message || '后台正在更新索引，列表和播放器仍可使用' }}
        </p>
        <p class="ml-auto whitespace-nowrap text-xs text-[var(--ok-text-secondary)]">
          {{ processedSongs }} / {{ totalSongs || '?' }}
          <span v-if="failedSongs > 0">（失败 {{ failedSongs }}）</span>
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
