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
      class="fixed z-50 max-h-[70vh] w-[340px] max-w-[90vw] overflow-y-auto rounded-2xl border border-white/15 bg-[rgba(20,28,50,0.95)] p-5 shadow-[0_16px_48px_rgba(0,0,0,0.4)] backdrop-blur-xl"
      :style="popupStyle"
    >
      <!-- Close button -->
      <button
        class="absolute right-3 top-3 grid h-7 w-7 cursor-pointer place-items-center rounded-full bg-white/10 text-white/70 transition hover:bg-white/20 hover:text-white"
        @click="emit('close')"
      >
        ✕
      </button>

      <!-- Loading state -->
      <div v-if="isLoading" class="py-8 text-center text-[rgba(220,231,255,0.7)]">
        加载中...
      </div>

      <!-- Content -->
      <template v-else>
        <!-- Header: Surface + Reading -->
        <div class="mb-4 pr-8">
          <div class="text-3xl font-bold text-white">
            {{ selectedToken?.surface }}
          </div>
          <div v-if="selectedToken?.reading" class="mt-1 text-base text-[rgba(200,180,220,0.9)]">
            {{ selectedToken.reading }}
            <span v-if="selectedToken?.romaji" class="ml-2 text-[rgba(160,200,220,0.8)]">
              ({{ selectedToken.romaji }})
            </span>
          </div>
        </div>

        <!-- Base form (if different from surface) -->
        <div
          v-if="selectedToken?.base && selectedToken.base !== selectedToken.surface"
          class="mb-4 rounded-lg bg-white/5 px-3 py-2"
        >
          <span class="text-xs text-[rgba(200,210,230,0.6)]">辞書形：</span>
          <span class="ml-1 text-white">{{ selectedToken.base }}</span>
        </div>

        <!-- POS -->
        <div v-if="selectedToken?.pos" class="mb-4">
          <span class="rounded-full bg-[rgba(140,180,220,0.2)] px-2.5 py-1 text-xs text-[rgba(180,200,240,0.9)]">
            {{ selectedToken.pos }}
          </span>
        </div>

        <!-- Divider -->
        <div class="mb-4 h-px bg-white/10"></div>

        <!-- Word entries from JMDict -->
        <div v-if="wordDetail?.entries && wordDetail.entries.length > 0" class="space-y-4">
          <div
            v-for="(entry, index) in wordDetail.entries"
            :key="index"
            class="rounded-lg bg-white/5 p-3"
          >
            <!-- Kanji forms -->
            <div v-if="entry.kanji.length > 0" class="mb-2 flex flex-wrap gap-2">
              <span
                v-for="k in entry.kanji"
                :key="k"
                class="rounded bg-[rgba(220,180,240,0.15)] px-2 py-0.5 text-sm text-white"
              >
                {{ k }}
              </span>
            </div>

            <!-- Kana forms -->
            <div v-if="entry.kana.length > 0" class="mb-2 flex flex-wrap gap-2">
              <span
                v-for="kn in entry.kana"
                :key="kn"
                class="text-sm text-[rgba(200,180,220,0.85)]"
              >
                {{ kn }}
              </span>
            </div>

            <!-- POS tags -->
            <div v-if="entry.pos && entry.pos.length > 0" class="mb-2 flex flex-wrap gap-1.5">
              <span
                v-for="p in entry.pos"
                :key="p"
                class="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-[rgba(200,210,230,0.7)]"
              >
                {{ p }}
              </span>
            </div>

            <!-- Glosses -->
            <ul v-if="entry.glosses.length > 0" class="mt-2 space-y-1 pl-4">
              <li
                v-for="(gloss, gi) in entry.glosses"
                :key="gi"
                class="list-disc text-sm leading-relaxed text-[rgba(220,230,250,0.85)]"
              >
                {{ gloss }}
              </li>
            </ul>
          </div>
        </div>

        <!-- No entries found -->
        <div v-else-if="!isLoading" class="py-4 text-center text-[rgba(220,231,255,0.5)]">
          <p>未找到词典释义</p>
          <p v-if="selectedToken?.glosses && selectedToken.glosses.length > 0" class="mt-3 text-left">
            <span class="text-xs text-[rgba(200,210,230,0.6)]">简要释义：</span>
            <br />
            <span class="text-sm text-[rgba(220,230,250,0.8)]">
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
