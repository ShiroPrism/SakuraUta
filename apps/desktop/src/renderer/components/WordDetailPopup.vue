<template>
  <Teleport to="body">
    <!-- Backdrop -->
    <div
      class="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm"
      @click="emit('close')"
    ></div>

    <!-- Popup -->
    <div
      ref="popupRef"
      class="ok-scroll fixed z-50 max-h-[70vh] w-[340px] max-w-[90vw] overflow-y-auto rounded-2xl border border-[var(--ok-shell-border)] bg-[var(--ok-rebuild-card)] p-5 shadow-[0_16px_48px_rgba(8,5,18,0.42)] backdrop-blur-xl"
      :style="popupStyle"
    >
      <!-- Close button -->
      <button
        class="absolute right-3 top-3 grid h-7 w-7 cursor-pointer place-items-center rounded-full bg-[var(--ok-control-bg)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click="emit('close')"
      >
        ✕
      </button>

      <!-- Loading state -->
      <div v-if="isLoading" class="py-8 text-center text-[var(--ok-text-secondary)]">
        加载中...
      </div>

      <!-- Content -->
      <template v-else>
        <!-- Header: Surface + Reading -->
        <div class="mb-4 pr-8">
          <div class="text-3xl font-bold text-[var(--ok-text-primary)]">
            {{ selectedToken?.surface }}
          </div>
          <div v-if="selectedToken?.reading" class="mt-1 text-base text-[var(--ok-token-reading)]">
            {{ selectedToken.reading }}
            <span v-if="selectedToken?.romaji" class="ml-2 text-[var(--ok-token-romaji)]">
              ({{ selectedToken.romaji }})
            </span>
          </div>
        </div>

        <!-- Base form (if different from surface) -->
        <div
          v-if="selectedToken?.base && selectedToken.base !== selectedToken.surface"
          class="mb-4 rounded-lg bg-[var(--ok-entry-card-bg)] px-3 py-2"
        >
          <span class="text-xs text-[var(--ok-text-muted)]">辞書形：</span>
          <span class="ml-1 text-[var(--ok-text-primary)]">{{ selectedToken.base }}</span>
        </div>

        <!-- POS -->
        <div v-if="selectedToken?.pos" class="mb-4">
          <span class="rounded-full bg-[var(--ok-token-pos-bg)] px-2.5 py-1 text-xs text-[var(--ok-token-pos-text)]">
            {{ selectedToken.pos }}
          </span>
        </div>

        <!-- Divider -->
        <div class="mb-4 h-px bg-[var(--ok-shell-divider)]"></div>

        <!-- Word entries from JMDict -->
        <div v-if="wordDetail?.entries && wordDetail.entries.length > 0" class="space-y-4">
          <div
            v-for="(entry, index) in wordDetail.entries"
            :key="index"
            class="rounded-lg border border-[var(--ok-shell-border)] bg-[var(--ok-entry-card-bg)] p-3"
          >
            <!-- Kanji forms -->
            <div v-if="entry.kanji.length > 0" class="mb-2 flex flex-wrap gap-2">
              <span
                v-for="k in entry.kanji"
                :key="k"
                class="rounded bg-[var(--ok-badge-idol-bg)] px-2 py-0.5 text-sm text-[var(--ok-text-primary)]"
              >
                {{ k }}
              </span>
            </div>

            <!-- Kana forms -->
            <div v-if="entry.kana.length > 0" class="mb-2 flex flex-wrap gap-2">
              <span
                v-for="kn in entry.kana"
                :key="kn"
                class="text-sm text-[var(--ok-token-reading)]"
              >
                {{ kn }}
              </span>
            </div>

            <!-- POS tags -->
            <div v-if="entry.pos && entry.pos.length > 0" class="mb-2 flex flex-wrap gap-1.5">
              <span
                v-for="p in entry.pos"
                :key="p"
                class="rounded bg-[var(--ok-token-pos-bg)] px-1.5 py-0.5 text-[10px] text-[var(--ok-token-pos-text)]"
              >
                {{ p }}
              </span>
            </div>

            <!-- Glosses -->
            <ul v-if="entry.glosses.length > 0" class="mt-2 space-y-1 pl-4">
              <li
                v-for="(gloss, gi) in entry.glosses"
                :key="gi"
                class="list-disc text-sm leading-relaxed text-[var(--ok-text-secondary)]"
              >
                {{ gloss }}
              </li>
            </ul>
          </div>
        </div>

        <!-- No entries found -->
        <div v-else-if="!isLoading" class="py-4 text-center text-[var(--ok-text-muted)]">
          <p>未找到词典释义</p>
          <p v-if="selectedToken?.glosses && selectedToken.glosses.length > 0" class="mt-3 text-left">
            <span class="text-xs text-[var(--ok-text-muted)]">简要释义：</span>
            <br />
            <span class="text-sm text-[var(--ok-text-secondary)]">
              {{ selectedToken.glosses.join('; ') }}
            </span>
          </p>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue';
import type { TokenDetail, WordDetailResponse } from '../../types/tokenization.js';

interface Point {
  x: number;
  y: number;
}

interface Props {
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoading: boolean;
  position: Point;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  close: [];
}>();

const popupRef = ref<HTMLElement | null>(null);

// Compute popup position, ensuring it stays within viewport
const popupStyle = computed(() => {
  const padding = 16;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 800;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 600;
  const popupWidth = 340;
  const popupMaxHeight = viewportHeight * 0.7;

  let x = props.position.x;
  let y = props.position.y;

  // Ensure popup doesn't go off right edge
  if (x + popupWidth > viewportWidth - padding) {
    x = viewportWidth - popupWidth - padding;
  }

  // Ensure popup doesn't go off left edge
  if (x < padding) {
    x = padding;
  }

  // Ensure popup doesn't go off bottom edge
  if (y + popupMaxHeight > viewportHeight - padding) {
    y = viewportHeight - popupMaxHeight - padding;
  }

  // Ensure popup doesn't go off top edge
  if (y < padding) {
    y = padding;
  }

  return {
    left: `${x}px`,
    top: `${y}px`
  };
});

// Handle escape key
const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Escape') {
    emit('close');
  }
};

onMounted(() => {
  document.addEventListener('keydown', handleKeydown);
});

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeydown);
});
</script>
