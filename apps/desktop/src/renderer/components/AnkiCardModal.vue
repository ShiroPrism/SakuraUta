<template>
  <Teleport to="body">
    <!-- Backdrop -->
    <div
      class="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
      @click="handleClose"
    ></div>

    <!-- Modal -->
    <div
      class="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[540px] max-w-[95vw] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-white/15 bg-[rgba(18,26,50,0.97)] shadow-[0_20px_60px_rgba(0,0,0,0.5)] backdrop-blur-xl"
    >
      <!-- Header -->
      <div class="flex items-start justify-between border-b border-white/10 px-6 py-4">
        <div class="flex-1 pr-4">
          <div class="flex items-baseline gap-3">
            <span class="text-2xl font-bold text-white">{{ baseForm }}</span>
            <span v-if="reading" class="rounded-full bg-[rgba(140,180,220,0.2)] px-2.5 py-0.5 text-sm text-[rgba(180,210,240,0.9)]">
              {{ reading }}
            </span>
          </div>
          <p class="mt-1 text-xs text-[rgba(200,220,255,0.5)]">选择歌词行作为例句，将制入 Anki 卡片</p>
        </div>
        <button
          class="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-full bg-white/10 text-white/60 transition hover:bg-white/20 hover:text-white"
          @click="handleClose"
        >
          ✕
        </button>
      </div>

      <!-- Quick range selector -->
      <div class="flex items-center gap-2 border-b border-white/10 px-6 py-2.5">
        <span class="text-xs text-[rgba(200,220,255,0.5)]">快速选中命中行的</span>
        <button
          v-for="range in [1, 2, 3]"
          :key="range"
          class="cursor-pointer rounded-full border border-white/20 px-3 py-0.5 text-xs text-[rgba(200,220,255,0.8)] transition hover:border-[#6d9ef7] hover:text-[#9dc5ff]"
          @click="selectRange(range)"
        >
          ±{{ range }} 行
        </button>
        <button
          class="ml-auto cursor-pointer text-xs text-[rgba(200,220,255,0.4)] transition hover:text-[rgba(200,220,255,0.7)]"
          @click="clearSelection"
        >
          清除
        </button>
      </div>

      <!-- Lyric list -->
      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div v-if="isLoadingLyrics" class="py-8 text-center text-sm text-[rgba(200,220,255,0.5)]">
          加载歌词中...
        </div>
        <div v-else-if="displayLines.length === 0" class="py-8 text-center text-sm text-[rgba(200,220,255,0.5)]">
          该歌曲暂无歌词数据
        </div>
        <div v-else class="space-y-1">
          <label
            v-for="(line, idx) in displayLines"
            :key="line.time"
            class="flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2 transition"
            :class="[
              selectedTimes.has(line.time) ? 'bg-[rgba(80,120,220,0.25)]' : 'hover:bg-white/5',
              isHitLine(line.time) ? 'border-l-2 border-[#5b8dee]' : 'border-l-2 border-transparent'
            ]"
          >
            <input
              type="checkbox"
              class="mt-0.5 h-4 w-4 shrink-0 accent-[#6d9ef7]"
              :checked="selectedTimes.has(line.time)"
              @change="toggleLine(line.time)"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2">
                <span
                  class="text-sm leading-relaxed"
                  :class="isHitLine(line.time) ? 'text-[#b0ccff]' : 'text-[rgba(220,230,255,0.75)]'"
                >{{ line.rawText }}</span>
              </div>
              <div v-if="line.translationText" class="mt-0.5 pl-[3.25rem] text-xs text-[rgba(180,200,240,0.45)]">
                {{ line.translationText }}
              </div>
            </div>
          </label>
        </div>
      </div>

      <!-- Back preview -->
      <div v-if="selectedLines.length > 0" class="border-t border-white/10 px-6 py-3">
        <p class="mb-1 text-[10px] uppercase tracking-widest text-[rgba(200,220,255,0.4)]">Back 预览（例句）</p>
        <div class="rounded-lg bg-white/5 px-3 py-2 text-sm leading-relaxed text-[rgba(220,235,255,0.85)]">
          <div v-for="(line, i) in selectedLines" :key="line.time">
            <span>{{ line.rawText }}</span>
            <span v-if="line.translationText" class="ml-2 text-xs text-[rgba(180,200,240,0.5)]">{{ line.translationText }}</span>
            <br v-if="i < selectedLines.length - 1" />
          </div>
        </div>
      </div>

      <!-- Footer: deck name + submit -->
      <div class="flex items-center gap-3 border-t border-white/10 px-6 py-4">
        <div class="flex flex-1 flex-col gap-1">
          <label class="text-[10px] uppercase tracking-widest text-[rgba(200,220,255,0.4)]">牌组名称</label>
          <input
            v-model="localDeckName"
            class="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-[rgba(220,235,255,0.9)] outline-none transition focus:border-[#6d9ef7] placeholder:text-white/25"
            placeholder="eggrolls-JLPT10k-v3"
          />
        </div>
        <div class="flex flex-col items-end gap-1">
          <span class="text-[10px] text-transparent">_</span>
          <button
            class="cursor-pointer rounded-xl bg-[#4f68d5] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#5d79e8] disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="selectedLines.length === 0 || isSubmitting"
            @click="handleSubmit"
          >
            <span v-if="isSubmitting">制卡中...</span>
            <span v-else>🃏 制卡</span>
          </button>
        </div>
      </div>

      <!-- Status feedback -->
      <div
        v-if="submitFeedback"
        class="border-t border-white/10 px-6 py-3 text-sm"
        :class="submitFeedback.type === 'error' ? 'text-[#ff9a9a]' : 'text-[#7dd3b0]'"
      >
        {{ submitFeedback.message }}
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import type { AnkiLyricLine, AnkiCardPayload } from '../../types/anki.js';

interface Props {
  visible: boolean;
  baseForm: string;
  reading: string;
  songId: string;
  hitTime: number;
  ankiConnectUrl: string;
  ankiDeckName: string;
  ankiMediaPath: string;
  ankiNoteType: string;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  close: [];
  submit: [payload: AnkiCardPayload];
}>();

const isLoadingLyrics = ref(false);
const allLines = ref<AnkiLyricLine[]>([]);
const selectedTimes = ref(new Set<number>());
const isSubmitting = ref(false);
const localDeckName = ref(props.ankiDeckName);
const submitFeedback = ref<{ type: 'success' | 'error'; message: string } | null>(null);

// The lyric lines to display (all lines of the song)
const displayLines = computed(() => allLines.value);

// Lines with matching base form — used to mark hit lines
const hitTimes = computed(() => {
  const results = new Set<number>();
  // The primary hit time is always a hit
  results.add(props.hitTime);
  return results;
});

const isHitLine = (time: number) => hitTimes.value.has(time);

// Ordered selected lines for preview / submission
const selectedLines = computed(() =>
  allLines.value.filter((l) => selectedTimes.value.has(l.time))
);

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function toggleLine(time: number) {
  const next = new Set(selectedTimes.value);
  if (next.has(time)) {
    next.delete(time);
  } else {
    next.add(time);
  }
  selectedTimes.value = next;
}

function selectRange(range: number) {
  const lines = allLines.value;
  const hitIdx = lines.findIndex((l) => l.time === props.hitTime);
  if (hitIdx === -1) return;
  const next = new Set(selectedTimes.value);
  for (let i = Math.max(0, hitIdx - range); i <= Math.min(lines.length - 1, hitIdx + range); i++) {
    next.add(lines[i].time);
  }
  selectedTimes.value = next;
}

function clearSelection() {
  selectedTimes.value = new Set();
}

async function loadLyrics() {
  const songId = props.songId.trim();
  if (!songId) return;
  isLoadingLyrics.value = true;
  try {
    const response = await fetch(`http://localhost:3001/api/lyrics-metadata?songId=${encodeURIComponent(songId)}`);
    if (!response.ok) throw new Error('歌词加载失败');
    const payload = await response.json() as { entries: AnkiLyricLine[] };
    allLines.value = payload.entries ?? [];
    // Pre-select the hit line
    selectedTimes.value = new Set([props.hitTime]);
  } catch {
    allLines.value = [];
  } finally {
    isLoadingLyrics.value = false;
  }
}

async function handleSubmit() {
  if (selectedLines.value.length === 0 || isSubmitting.value) return;

  submitFeedback.value = null;
  isSubmitting.value = true;

  // Determine audio time range: from first selected line, to next line after last selected (or +2s)
  const sorted = [...selectedLines.value].sort((a, b) => a.time - b.time);
  const audioStartSec = sorted[0].time;
  const lastSelected = sorted[sorted.length - 1];
  const linesAfterLast = allLines.value.filter((l) => l.time > lastSelected.time);
  const audioEndSec = linesAfterLast.length > 0
    ? Math.min(linesAfterLast[0].time, lastSelected.time + 4)
    : lastSelected.time + 2;

  const payload: AnkiCardPayload = {
    baseForm: props.baseForm,
    reading: props.reading,
    songId: props.songId,
    selectedLines: sorted,
    deckName: localDeckName.value.trim() || 'eggrolls-JLPT10k-v3',
    noteType: props.ankiNoteType,
    ankiConnectUrl: props.ankiConnectUrl,
    mediaPath: props.ankiMediaPath,
    audioFilePath: '',
    audioStartSec,
    audioEndSec
  };

  emit('submit', payload);
}

function handleClose() {
  if (isSubmitting.value) return;
  submitFeedback.value = null;
  emit('close');
}

function setFeedback(type: 'success' | 'error', message: string) {
  isSubmitting.value = false;
  submitFeedback.value = { type, message };
}

// Expose so parent can set feedback after submit resolves
defineExpose({ setFeedback });

watch(() => props.visible, (val) => {
  if (val) {
    localDeckName.value = props.ankiDeckName;
    submitFeedback.value = null;
    isSubmitting.value = false;
    loadLyrics();
  }
});

watch(() => props.ankiDeckName, (val) => {
  localDeckName.value = val;
});

const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && props.visible) {
    handleClose();
  }
};

onMounted(() => {
  document.addEventListener('keydown', handleKeydown);
  if (props.visible) {
    localDeckName.value = props.ankiDeckName;
    loadLyrics();
  }
});

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeydown);
});
</script>
