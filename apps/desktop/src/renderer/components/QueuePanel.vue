<template>
  <Teleport to="body">
    <aside class="ok-queue-panel" :class="{ 'is-open': open }" role="region" aria-label="播放队列" :aria-hidden="!open">
      <header class="ok-queue-panel__header">
        <div class="ok-queue-panel__heading">
          <h2 class="ok-queue-panel__title">播放队列</h2>
          <span class="ok-queue-panel__count">
            <template v-if="queueMode === 'hits' && hitQueueHasMore">
              已加载 {{ queue.length }} / {{ hitQueueTotalHits }} 条
            </template>
            <template v-else>{{ queue.length }} 条</template>
          </span>
        </div>
        <button class="ok-queue-panel__close" type="button" aria-label="关闭播放队列" @click="emit('close')">
          <X :size="16" />
        </button>
      </header>
      <p v-if="queueSource.label" class="ok-queue-panel__source">{{ queueSource.label }}</p>

      <template v-if="open">
        <div v-if="queue.length === 0" class="ok-queue-panel__empty">
          <ListMusic :size="28" aria-hidden="true" />
          <p>从搜索、歌曲、文件夹或在线歌单开始播放后，队列会显示在这里</p>
        </div>

        <ul v-else-if="queueMode === 'hits'" class="ok-queue-panel__list ok-scroll">
          <li
            v-for="(entry, index) in visibleQueue"
            :key="`${entry.songId}-${entry.time}-${index}`"
            class="ok-queue-panel__entry"
          >
            <button
              type="button"
              class="ok-queue-panel__item"
              :class="{ 'is-current': isCurrentEntry(index) }"
              :aria-current="isCurrentEntry(index) || undefined"
              @click="emit('play', index)"
            >
              <span class="ok-queue-panel__indicator" aria-hidden="true">
                <Volume2 v-if="isCurrentEntry(index)" :size="14" />
              </span>
              <span class="ok-queue-panel__texts">
                <span class="ok-queue-panel__lyric">{{ entry.rawText || entry.songTitle }}</span>
                <span class="ok-queue-panel__song">{{ entry.songTitle }}</span>
              </span>
              <span class="ok-queue-panel__time">{{ formatTime(entry.time) }}</span>
            </button>
            <button
              v-if="!isCurrentEntry(index)"
              type="button"
              class="ok-queue-panel__remove"
              aria-label="从队列移除"
              @click.stop="emit('remove', index)"
            >
              <X :size="14" />
            </button>
          </li>
        </ul>

        <ol v-else class="ok-queue-panel__list ok-queue-panel__list--tracks ok-scroll">
          <li
            v-for="(entry, index) in visibleQueue"
            :key="`${entry.songId}-${index}`"
            class="ok-queue-panel__track-entry"
          >
            <button
              type="button"
              class="ok-queue-panel__track"
              :class="{ 'is-current': isCurrentEntry(index) }"
              :aria-current="isCurrentEntry(index) ? 'true' : undefined"
              @click="emit('play', index)"
            >
              <span
                v-if="isCurrentEntry(index)"
                data-current-track-marker
                aria-hidden="true"
                class="ok-queue-panel__current-marker"
              ></span>
              <span class="ok-queue-panel__track-index" aria-hidden="true">{{ index + 1 }}</span>
              <span class="ok-queue-panel__track-texts">
                <span class="ok-queue-panel__track-title">
                  <Volume2 v-if="isCurrentEntry(index)" :size="14" class="ok-queue-panel__track-icon" />
                  <span class="ok-queue-panel__track-title-text">{{ entry.title }}</span>
                </span>
                <span class="ok-queue-panel__track-album">{{ entry.album || '—' }}</span>
              </span>
              <span class="ok-queue-panel__track-duration">{{ formatQueueDuration(entry.durationSec) }}</span>
            </button>
          </li>
        </ol>

        <div
          v-if="queue.length > 0 && (hasMoreEntries || (queueMode === 'hits' && hitQueueHasMore))"
          class="ok-queue-panel__more"
        >
          <button
            type="button"
            class="ok-queue-panel__more-button"
            :disabled="hitQueueIsLoading"
            @click="showMoreOrLoadMore"
          >
            {{ hitQueueIsLoading ? '加载中…' : '显示更多' }}
          </button>
          <span v-if="hasMoreEntries" class="ok-queue-panel__more-count">
            已显示 {{ visibleQueue.length }} / {{ queue.length }} 条
          </span>
          <span v-else class="ok-queue-panel__more-count">
            已加载 {{ queue.length }} / {{ hitQueueTotalHits }} 条
          </span>
          <span v-if="hitQueueLoadError" class="ok-queue-panel__more-error">{{ hitQueueLoadError }}</span>
        </div>
      </template>
    </aside>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ListMusic, Volume2, X } from '@lucide/vue';
import type { PlaybackQueueEntry, PlaybackQueueMode, PlaybackQueueSource } from '@shared/types/playbackQueue.js';
import { formatQueueDuration } from '../utils/playbackQueue.js';
import {
  INITIAL_QUEUE_ENTRY_LIMIT,
  QUEUE_ENTRY_PAGE,
  queueVisibleCount,
  revealQueuePage
} from '../utils/queuePaging.js';

interface Props {
  open: boolean;
  queue: PlaybackQueueEntry[];
  currentIndex: number;
  queueMode: PlaybackQueueMode;
  queueSource: PlaybackQueueSource;
  /** 命中队列：后端结果总数 / 是否还有下一页（用于「已加载 X / Y」）。 */
  hitQueueTotalHits: number;
  hitQueueHasMore: boolean;
  hitQueueIsLoading: boolean;
  hitQueueLoadError: string;
  loadMoreHits: () => Promise<number | null>;
  /**
   * Whether a current queue entry exists (App binds `currentQueueIndex >= 0`,
   * not the audio play/pause state) — drives highlight and remove protection.
   */
  playing: boolean;
  formatTime: (seconds: number) => string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  close: [];
  play: [index: number];
  remove: [index: number];
}>();

const renderLimit = ref(INITIAL_QUEUE_ENTRY_LIMIT);
const visibleQueue = computed(() =>
  props.queue.slice(0, queueVisibleCount(props.queue.length, props.currentIndex, renderLimit.value))
);
const hasMoreEntries = computed(() => visibleQueue.value.length < props.queue.length);
const showMore = () => {
  renderLimit.value += QUEUE_ENTRY_PAGE;
};

const showMoreOrLoadMore = async () => {
  if (hasMoreEntries.value) {
    showMore();
    return;
  }
  if (props.queueMode !== 'hits' || !props.hitQueueHasMore) {
    return;
  }
  const firstNewIndex = await props.loadMoreHits();
  if (firstNewIndex !== null) {
    showMore();
  }
};

const firstEntryKey = computed(() => {
  const first = props.queue[0];
  if (!first) {
    return '';
  }
  return first.mode === 'hits' ? `hits:${first.songId}:${first.time}` : `tracks:${first.songId}`;
});

// 只有整体替换队列才回到 200；续页在末尾追加时保留用户已展开的渲染范围。
watch([() => props.queueMode, () => props.queueSource.kind, () => props.queueSource.label, firstEntryKey], () => {
  renderLimit.value = revealQueuePage(props.queue.length, props.currentIndex, INITIAL_QUEUE_ENTRY_LIMIT);
});

// 当前项越过 DOM 前缀时揭示整页已加载条目，避免看起来像逐条请求。
watch(
  () => props.currentIndex,
  (index) => {
    const nextLimit = revealQueuePage(props.queue.length, index, renderLimit.value);
    if (nextLimit !== renderLimit.value) {
      renderLimit.value = nextLimit;
    }
  },
  { immediate: true }
);

const isCurrentEntry = (index: number) => props.playing && index === props.currentIndex;

// Esc closes the panel while it is open. One Escape also closes the player-bar
// popovers — by design there is no layered arbitration between them.
const onGlobalKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && props.open) {
    emit('close');
  }
};

onMounted(() => {
  document.addEventListener('keydown', onGlobalKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onGlobalKeyDown);
});
</script>

<style scoped>
.ok-queue-panel {
  position: fixed;
  top: 38px;
  right: 0;
  bottom: 84px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  width: 360px;
  background: var(--ok-surface-1);
  border-left: 1px solid var(--ok-border);
  transform: translateX(100%);
  visibility: hidden;
  transition:
    transform var(--ok-motion-slow) var(--ok-ease),
    visibility 0s var(--ok-motion-slow);
}

.ok-queue-panel.is-open {
  transform: translateX(0);
  visibility: visible;
  transition: transform var(--ok-motion-slow) var(--ok-ease);
}

.ok-queue-panel__header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px 8px;
  border-bottom: 1px solid var(--ok-border);
}

.ok-queue-panel__heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ok-queue-panel__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--ok-text-primary);
}

.ok-queue-panel__count {
  padding: 2px 8px;
  border-radius: 9999px;
  background: var(--ok-surface-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--ok-text-secondary);
}

.ok-queue-panel__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: auto;
  height: 28px;
  width: 28px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--ok-text-secondary);
  cursor: pointer;
  transition:
    background-color var(--ok-motion-quick) var(--ok-ease),
    color var(--ok-motion-quick) var(--ok-ease);
}

.ok-queue-panel__source {
  margin: 0;
  padding: 6px 16px 8px;
  border-bottom: 1px solid var(--ok-divider);
  overflow: hidden;
  color: var(--ok-text-muted);
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ok-queue-panel__close:hover {
  background: var(--ok-surface-3);
  color: var(--ok-text-primary);
}

.ok-queue-panel__close:active {
  background: var(--ok-surface-active);
}

.ok-queue-panel__close:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 1px;
}

.ok-queue-panel__empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  color: var(--ok-text-muted);
  font-size: 13px;
  text-align: center;
}

.ok-queue-panel__list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 8px;
  list-style: none;
  overflow-y: auto;
}

.ok-queue-panel__list--tracks {
  gap: 2px;
}

.ok-queue-panel__more {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 16px 10px;
  border-top: 1px solid var(--ok-divider);
}

.ok-queue-panel__more-button {
  border: 1px solid var(--ok-border);
  border-radius: 8px;
  background: var(--ok-surface-2);
  color: var(--ok-text-primary);
  padding: 6px 12px;
  font-size: 12px;
  cursor: pointer;
  transition: background-color var(--ok-motion-quick) var(--ok-ease);
}

.ok-queue-panel__more-button:hover {
  background: var(--ok-surface-3);
}

.ok-queue-panel__more-button:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.ok-queue-panel__more-button:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 1px;
}

.ok-queue-panel__more-count {
  color: var(--ok-text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.ok-queue-panel__more-error {
  color: var(--ok-danger);
  font-size: 11px;
}

.ok-queue-panel__entry {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-right: 4px;
  border-radius: 8px;
}

.ok-queue-panel__item {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--ok-motion-quick) var(--ok-ease);
}

.ok-queue-panel__item:hover {
  background: var(--ok-surface-3);
}

.ok-queue-panel__item:active {
  background: var(--ok-surface-active);
}

.ok-queue-panel__item:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 1px;
}

.ok-queue-panel__indicator {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 16px;
  color: var(--ok-brand-text);
}

.ok-queue-panel__texts {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ok-queue-panel__lyric {
  overflow: hidden;
  font-size: 13px;
  line-height: 1.4;
  color: var(--ok-text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ok-queue-panel__item.is-current .ok-queue-panel__lyric {
  color: var(--ok-brand-text);
}

.ok-queue-panel__song {
  overflow: hidden;
  font-size: 11px;
  color: var(--ok-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ok-queue-panel__time {
  flex-shrink: 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--ok-text-muted);
}

.ok-queue-panel__remove {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  height: 24px;
  width: 24px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--ok-text-muted);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity var(--ok-motion-quick) var(--ok-ease),
    background-color var(--ok-motion-quick) var(--ok-ease),
    color var(--ok-motion-quick) var(--ok-ease);
}

.ok-queue-panel__entry:hover .ok-queue-panel__remove,
.ok-queue-panel__remove:focus-visible {
  opacity: 1;
}

.ok-queue-panel__remove:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 1px;
}

.ok-queue-panel__remove:hover {
  background: var(--ok-surface-3);
  color: var(--ok-danger);
}

.ok-queue-panel__track-entry {
  display: flex;
  min-width: 0;
}

.ok-queue-panel__track {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--ok-motion-quick) var(--ok-ease);
}

.ok-queue-panel__track:hover {
  background: var(--ok-surface-3);
}

.ok-queue-panel__track:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 1px;
}

.ok-queue-panel__track.is-current {
  border-color: var(--ok-brand-muted);
  background: var(--ok-current-track-bg);
}

.ok-queue-panel__track.is-current:hover {
  background: var(--ok-current-track-bg-hover);
}

.ok-queue-panel__current-marker {
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: 0;
  width: 3px;
  border-radius: 9999px;
  background: var(--ok-brand);
  pointer-events: none;
}

.ok-queue-panel__track-index {
  flex-shrink: 0;
  width: 22px;
  color: var(--ok-text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.ok-queue-panel__track-texts {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ok-queue-panel__track-title {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: var(--ok-text-primary);
  font-size: 13px;
  line-height: 1.4;
}

.ok-queue-panel__track.is-current .ok-queue-panel__track-title {
  color: var(--ok-brand-text);
  font-weight: 600;
}

.ok-queue-panel__track-icon {
  flex-shrink: 0;
  color: var(--ok-brand-text);
}

.ok-queue-panel__track-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ok-queue-panel__track-album {
  overflow: hidden;
  color: var(--ok-text-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ok-queue-panel__track-duration {
  flex-shrink: 0;
  color: var(--ok-text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>
