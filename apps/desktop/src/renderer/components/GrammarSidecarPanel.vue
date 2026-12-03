<template>
  <div
    class="grammar-sidecar-panel flex h-full min-h-0 min-w-0 max-w-full flex-col overflow-hidden"
    data-testid="grammar-sidecar-panel"
  >
    <div
      v-if="panelState === 'loading'"
      class="grid min-h-0 flex-1 place-items-center text-sm text-[var(--ok-text-secondary)]"
      role="status"
    >
      {{ t('grammar.sidecar.loading') }}
    </div>

    <div
      v-else-if="panelState === 'error'"
      class="mx-4 my-3 rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-2)] px-4 py-3 text-sm text-[var(--ok-danger)]"
      role="alert"
    >
      {{ error }}
    </div>

    <div
      v-else-if="panelState === 'idle'"
      class="mx-4 my-3 rounded-[10px] border border-[var(--ok-divider)] px-4 py-3 text-xs leading-5 text-[var(--ok-text-muted)]"
      role="status"
    >
      {{ t('grammar.sidecar.idle') }}
    </div>

    <div
      v-else-if="panelState !== 'ready'"
      class="mx-4 my-3 rounded-[10px] border px-4 py-3"
      :class="
        statusMessage.tone === 'warning'
          ? 'border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)]'
          : 'border-[var(--ok-divider)] bg-transparent'
      "
      role="status"
    >
      <p
        class="text-sm font-semibold"
        :class="statusMessage.tone === 'warning' ? 'text-[var(--ok-text-primary)]' : 'text-[var(--ok-text-muted)]'"
      >
        {{ statusMessage.title }}
      </p>
      <p class="mt-1 text-xs leading-5 text-[var(--ok-text-secondary)]">{{ statusMessage.description }}</p>
      <p v-if="status === 'invalid'" class="mt-2 text-xs text-[var(--ok-text-muted)]">
        {{
          t('grammar.sidecar.invalidDetail', {
            message: result?.status === 'invalid' ? result.message : t('grammar.sidecar.invalidFallback')
          })
        }}
      </p>
      <p v-else-if="status === 'unmatched'" class="mt-2 text-xs text-[var(--ok-text-muted)]">
        {{ t('grammar.sidecar.unmatchedDetail') }}
      </p>
    </div>

    <template v-else-if="presentation">
      <p
        v-if="alignmentMessage"
        class="shrink-0 px-4 pt-2.5 pb-1 text-xs leading-5 text-[var(--ok-text-muted)]"
        role="status"
      >
        {{ alignmentMessage }}
      </p>
      <GrammarBlockListPanel
        v-show="view === 'overview'"
        ref="listPanel"
        :blocks="sections"
        :active-block-ids="activeSectionBlockIds"
        :playback-cue-suppressed="previewingBlockId !== null"
        :follow-enabled="view === 'overview'"
        @select-block="openBlockDetail"
      />

      <GrammarBlockDetailPanel
        v-if="view === 'detail' && selectedBlock"
        :block="selectedBlock"
        :ordinal="selectedOrdinal"
        :has-previous="hasPreviousBlock"
        :has-next="hasNextBlock"
        :overlaps="selectedOverlaps"
        :shared-span-cue="selectedSharedSpanCue"
        :playback-cue-suppressed="previewingBlockId !== null"
        :is-previewing="previewingBlockId === selectedBlock.block.blockId"
        :is-preview-pending="pendingPreviewBlockId === selectedBlock.block.blockId"
        :pending-line-id="lastPreviewedLineId"
        :shadow-playback-time="shadowPlaybackTime"
        :pinned-preview-line-time="previewPinnedLineTime"
        :focus-on-mount="focusDetailHeadingOnMount"
        :preview-disabled="selectedBlockPreviewRange === null"
        :hide-source="hideSource"
        :source-visually-hidden="sourceVisuallyHidden"
        @back="returnToOverview"
        @previous="navigateSelectedBlock(-1)"
        @next="navigateSelectedBlock(1)"
        @toggle-preview="toggleBlockPreview"
        @play-line="playBlockLine(selectedBlock.block.blockId, $event)"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { GrammarSidecarResult } from '@okashi/core';
import GrammarBlockDetailPanel from './GrammarBlockDetailPanel.vue';
import GrammarBlockListPanel from './GrammarBlockListPanel.vue';
import type { DisplayLyricLine } from '../types/lyrics.js';
import type { ActiveGrammarDetailContext } from '../utils/paragraphTokenization.js';
import { readGrammarPanelView, writeGrammarPanelView } from '../composables/useGrammarPanelView.js';
import {
  buildGrammarBlockSections,
  buildGrammarPanelPresentation,
  getGrammarBlockPreviewRange,
  getGrammarLinePreviewRange,
  grammarStatusMessage,
  grammarAlignmentMessage,
  resolveGrammarDetailCurrentLineId,
  resolvePlaybackFollowedBlockId,
  resolveGrammarPanelState
} from '../utils/grammarPanel.js';

interface Props {
  result: GrammarSidecarResult | null;
  displayLines: DisplayLyricLine[];
  activeLyricIndex: number;
  isLoading: boolean;
  error: string;
  isShadowPlaying: boolean;
  shadowActiveKey: string;
  shadowPendingKey: string;
  shadowPlaybackTime: number | null;
  pinnedPreviewLineTime: number | null;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  stopShadowReading: () => void;
  hideSource?: boolean;
  sourceVisuallyHidden?: boolean;
}

interface GrammarBlockListPanelExpose {
  focusBlock: (blockId: string) => void;
}

type GrammarView = 'overview' | 'detail';

const props = defineProps<Props>();
const { t } = useI18n();

const emit = defineEmits<{
  'detail-context-change': [context: ActiveGrammarDetailContext | null];
}>();

const GRAMMAR_BLOCK_PREVIEW_PREFIX = 'grammar-block:';
const GRAMMAR_PREVIEW_PROBE_TIMEOUT_MS = 5_000;

const panelState = computed(() => resolveGrammarPanelState(props.result, props.isLoading, props.error));
const status = computed(() => props.result?.status ?? 'missing');
const statusMessage = computed(() => grammarStatusMessage(status.value === 'ready' ? 'missing' : status.value));
const alignmentMessage = computed(() =>
  props.result?.status === 'ready' ? grammarAlignmentMessage(props.result.alignment) : null
);
const presentation = computed(() =>
  props.result?.status === 'ready'
    ? buildGrammarPanelPresentation(props.result.analysis, props.displayLines, props.activeLyricIndex)
    : null
);
const sections = computed(() => (presentation.value ? buildGrammarBlockSections(presentation.value.blocks) : []));
const activeSectionBlockIds = computed(() => {
  const sectionIds = new Set(sections.value.map((entry) => entry.block.block.blockId));
  return presentation.value?.activeBlockIds.filter((blockId) => sectionIds.has(blockId)) ?? [];
});
const analysisIdentity = computed(() => (props.result?.status === 'ready' ? props.result.contentHash : null));
const analysis = computed(() => (props.result?.status === 'ready' ? props.result.analysis : null));
// 离开页签 / 关闭播放面板会卸载本组件；同一次分析内恢复原浏览位置（详情页不丢）。
const restoredView = readGrammarPanelView(analysisIdentity.value);
const view = ref<GrammarView>(restoredView.view);
const selectedBlockId = ref<string | null>(restoredView.blockId);
if (restoredView.view === 'detail' && selectedBlockId.value === null && sections.value.length > 0) {
  selectedBlockId.value =
    resolvePlaybackFollowedBlockId(
      activeSectionBlockIds.value,
      null,
      sections.value.map((entry) => entry.block.block.blockId)
    ) ?? sections.value[0].block.block.blockId;
}
const lastViewedBlockId = ref<string | null>(selectedBlockId.value);
const pendingRestorePlaybackSync = ref(restoredView.view === 'detail' && restoredView.blockId !== null);
const focusDetailHeadingOnMount = ref(false);
const listPanel = ref<GrammarBlockListPanelExpose | null>(null);
const pendingPreviewKey = ref<string | null>(null);
const lastPreviewedBlockId = ref<string | null>(null);
const lastPreviewedLineId = ref<string | null>(null);
let previewProbeTimeout: number | null = null;

const selectedIndex = computed(() =>
  sections.value.findIndex((entry) => entry.block.block.blockId === selectedBlockId.value)
);
const selectedEntry = computed(() => (selectedIndex.value >= 0 ? sections.value[selectedIndex.value] : null));
const selectedBlock = computed(() => selectedEntry.value?.block ?? null);
const selectedOrdinal = computed(() => selectedEntry.value?.ordinal ?? 1);
const selectedOverlaps = computed(() => selectedEntry.value?.overlaps ?? false);
const selectedSharedSpanCue = computed(() => selectedEntry.value?.sharedSpan.cue ?? null);
const hasPreviousBlock = computed(() => selectedIndex.value > 0);
const hasNextBlock = computed(() => selectedIndex.value >= 0 && selectedIndex.value < sections.value.length - 1);
const selectedBlockPreviewRange = computed(() =>
  selectedBlock.value
    ? getGrammarBlockPreviewRange(selectedBlock.value.block, {
        sourceLines: selectedBlock.value.sourceLines,
        displayLines: props.displayLines
      })
    : null
);
const previewingBlockId = computed(() => {
  if (!props.isShadowPlaying || !props.shadowActiveKey.startsWith(GRAMMAR_BLOCK_PREVIEW_PREFIX)) {
    return null;
  }
  return props.shadowActiveKey.slice(GRAMMAR_BLOCK_PREVIEW_PREFIX.length);
});
const pendingPreviewBlockId = computed(() => {
  if (props.isShadowPlaying && props.shadowActiveKey.startsWith(GRAMMAR_BLOCK_PREVIEW_PREFIX)) {
    return null;
  }
  const key = props.shadowPendingKey.startsWith(GRAMMAR_BLOCK_PREVIEW_PREFIX)
    ? props.shadowPendingKey
    : pendingPreviewKey.value;
  return key?.startsWith(GRAMMAR_BLOCK_PREVIEW_PREFIX) ? key.slice(GRAMMAR_BLOCK_PREVIEW_PREFIX.length) : null;
});
const previewPinnedLineTime = computed(() => {
  const targetBlockId = tokenizationTargetBlock.value?.block.blockId ?? null;
  if (
    targetBlockId === null ||
    targetBlockId !== lastPreviewedBlockId.value ||
    previewingBlockId.value !== null ||
    pendingPreviewBlockId.value !== null
  ) {
    return null;
  }
  return props.pinnedPreviewLineTime;
});

const tokenizationTargetBlock = computed(() => {
  if (view.value === 'detail' && selectedBlock.value) {
    return selectedBlock.value;
  }
  const activeId = activeSectionBlockIds.value[0];
  if (activeId) {
    const activeSection = sections.value.find((entry) => entry.block.block.blockId === activeId);
    if (activeSection) {
      return activeSection.block;
    }
  }
  if (lastViewedBlockId.value) {
    const lastSection = sections.value.find((entry) => entry.block.block.blockId === lastViewedBlockId.value);
    if (lastSection) {
      return lastSection.block;
    }
  }
  return sections.value[0]?.block ?? null;
});

const tokenizationTargetPreviewRange = computed(() =>
  tokenizationTargetBlock.value
    ? getGrammarBlockPreviewRange(tokenizationTargetBlock.value.block, {
        sourceLines: tokenizationTargetBlock.value.sourceLines,
        displayLines: props.displayLines
      })
    : null
);

const activeDetailContext = computed<ActiveGrammarDetailContext | null>(() => {
  if (panelState.value !== 'ready' || !tokenizationTargetBlock.value) {
    return null;
  }
  const targetBlock = tokenizationTargetBlock.value;
  const blockId = targetBlock.block.blockId;
  const isPreviewing = previewingBlockId.value === blockId;
  const isPreviewPending = pendingPreviewBlockId.value === blockId;
  const currentLineId = resolveGrammarDetailCurrentLineId({
    block: targetBlock,
    playbackCueSuppressed: previewingBlockId.value !== null,
    isPreviewing,
    isPreviewPending,
    pendingLineId: lastPreviewedLineId.value,
    shadowPlaybackTime: props.shadowPlaybackTime,
    pinnedPreviewLineTime: previewPinnedLineTime.value
  });
  return {
    block: targetBlock,
    inDetailView: view.value === 'detail',
    currentLineId,
    previewDisabled: tokenizationTargetPreviewRange.value === null,
    previewingLineId: isPreviewing || isPreviewPending ? lastPreviewedLineId.value : null
  };
});

watch(
  activeDetailContext,
  (context) => {
    emit('detail-context-change', context);
  },
  { immediate: true }
);

function grammarBlockPreviewKey(blockId: string): string {
  return `${GRAMMAR_BLOCK_PREVIEW_PREFIX}${blockId}`;
}

function ownsPreviewRequest(): boolean {
  if (props.shadowPendingKey) {
    return props.shadowPendingKey.startsWith(GRAMMAR_BLOCK_PREVIEW_PREFIX);
  }
  if (props.shadowActiveKey || props.isShadowPlaying) {
    return props.shadowActiveKey.startsWith(GRAMMAR_BLOCK_PREVIEW_PREFIX);
  }
  return pendingPreviewKey.value?.startsWith(GRAMMAR_BLOCK_PREVIEW_PREFIX) === true;
}

function clearPreviewProbeTimeout() {
  if (previewProbeTimeout !== null) {
    window.clearTimeout(previewProbeTimeout);
    previewProbeTimeout = null;
  }
}

function clearPendingPreviewOwnership() {
  pendingPreviewKey.value = null;
  clearPreviewProbeTimeout();
}

function startPreviewProbeTimeout(key: string) {
  clearPreviewProbeTimeout();
  void nextTick().then(() => {
    if (pendingPreviewKey.value !== key) {
      return;
    }
    if (props.shadowPendingKey !== key) {
      // Failure and already-ready probes can both settle before the next Vue
      // flush. In either case local pending ownership is no longer the truth.
      clearPendingPreviewOwnership();
      return;
    }

    previewProbeTimeout = window.setTimeout(() => {
      previewProbeTimeout = null;
      if (pendingPreviewKey.value !== key) {
        return;
      }

      const stillOurs = props.shadowPendingKey === key;
      pendingPreviewKey.value = null;
      if (stillOurs) {
        // A stalled metadata probe must not leave the controls claiming a
        // preview exists. Cancellation happens before useShadowReading commits,
        // so the main audio was never paused by this request.
        props.stopShadowReading();
      }
    }, GRAMMAR_PREVIEW_PROBE_TIMEOUT_MS);
  });
}

function stopOwnedPreview() {
  const owned = ownsPreviewRequest();
  clearPendingPreviewOwnership();
  if (owned) {
    props.stopShadowReading();
  }
}

function openBlockDetail(blockId: string) {
  const exists = sections.value.some((entry) => entry.block.block.blockId === blockId);
  if (!exists) {
    return;
  }
  stopOwnedPreview();
  if (lastPreviewedBlockId.value !== blockId) {
    lastPreviewedBlockId.value = null;
  }
  lastPreviewedLineId.value = null;
  pendingRestorePlaybackSync.value = false;
  focusDetailHeadingOnMount.value = true;
  selectedBlockId.value = blockId;
  view.value = 'detail';
}

function navigateSelectedBlock(delta: -1 | 1) {
  const currentIndex = selectedIndex.value;
  if (currentIndex < 0) {
    return;
  }
  const target = sections.value[currentIndex + delta];
  if (!target) {
    return;
  }
  stopOwnedPreview();
  lastPreviewedBlockId.value = null;
  lastPreviewedLineId.value = null;
  pendingRestorePlaybackSync.value = false;
  focusDetailHeadingOnMount.value = false;
  selectedBlockId.value = target.block.block.blockId;
}

function returnToOverview() {
  const returnBlockId = selectedBlockId.value;
  stopOwnedPreview();
  lastPreviewedBlockId.value = null;
  lastPreviewedLineId.value = null;
  pendingRestorePlaybackSync.value = false;
  view.value = 'overview';
  selectedBlockId.value = null;
  focusDetailHeadingOnMount.value = false;
  void nextTick(() => {
    if (returnBlockId) {
      listPanel.value?.focusBlock(returnBlockId);
    }
  });
}

function resetToOverview() {
  stopOwnedPreview();
  lastPreviewedBlockId.value = null;
  lastPreviewedLineId.value = null;
  pendingRestorePlaybackSync.value = false;
  view.value = 'overview';
  selectedBlockId.value = null;
  lastViewedBlockId.value = null;
  focusDetailHeadingOnMount.value = false;
}

function syncDetailToActivePlaybackBlock() {
  const activeBlockIds = activeSectionBlockIds.value;
  if (view.value !== 'detail' || sections.value.length === 0 || activeBlockIds.length === 0) {
    return;
  }
  const targetBlockId = resolvePlaybackFollowedBlockId(
    activeBlockIds,
    selectedBlockId.value,
    sections.value.map((entry) => entry.block.block.blockId)
  );
  if (!targetBlockId || targetBlockId === selectedBlockId.value) {
    return;
  }
  focusDetailHeadingOnMount.value = false;
  selectedBlockId.value = targetBlockId;
}

if (pendingRestorePlaybackSync.value && sections.value.length > 0) {
  pendingRestorePlaybackSync.value = false;
  syncDetailToActivePlaybackBlock();
}

watch(
  () => sections.value.length,
  (length) => {
    if (pendingRestorePlaybackSync.value && length > 0) {
      pendingRestorePlaybackSync.value = false;
      syncDetailToActivePlaybackBlock();
    }
  }
);

watch(
  () => activeSectionBlockIds.value.join('\0'),
  () => {
    syncDetailToActivePlaybackBlock();
  }
);

function toggleBlockPreview(blockId: string) {
  const block = presentation.value?.blocks.find((candidate) => candidate.block.blockId === blockId);
  if (!block) {
    return;
  }
  const range = getGrammarBlockPreviewRange(block.block, {
    sourceLines: block.sourceLines,
    displayLines: props.displayLines
  });
  if (!range) {
    return;
  }

  const key = grammarBlockPreviewKey(blockId);
  const samePendingPreview = pendingPreviewKey.value === key || props.shadowPendingKey === key;
  const sameActivePreview = props.isShadowPlaying && props.shadowActiveKey === key;
  if (samePendingPreview || sameActivePreview) {
    stopOwnedPreview();
    return;
  }

  // 整段试听以段为单位重新起播，行级身份随之失效。
  lastPreviewedLineId.value = null;

  // `useShadowReading` publishes success only after its metadata probe. Keep
  // local pending ownership so leaving the panel can still cancel this request.
  pendingPreviewKey.value = key;
  lastPreviewedBlockId.value = blockId;
  startPreviewProbeTimeout(key);
  try {
    props.playSingleLine(range.startSec, range.endSec, key);
  } catch {
    clearPendingPreviewOwnership();
    props.stopShadowReading();
  }
}

/**
 * 原文行试听：只播放点击的那一句（由 `getGrammarLinePreviewRange` 按全仓单句口径计算结束点）。
 *
 * 行级试听沿用 `grammar-block:${blockId}` 这个 key，因此头部的「试听中」/「停止试听」
 * 与左栏分词、详情当前句的跟随都不需要第二套所有权。`useShadowReading` 对同一 key
 * 的再次调用只会停止，所以在同一段内换行时必须先停一次再起播。
 */
function playBlockLine(blockId: string, lineId: string) {
  const block = presentation.value?.blocks.find((candidate) => candidate.block.blockId === blockId);
  if (!block) {
    return;
  }
  const range = getGrammarLinePreviewRange(block.block, block.sourceLines, lineId, props.displayLines);
  if (!range) {
    return;
  }

  const key = grammarBlockPreviewKey(blockId);
  const sameOwnedPreview =
    (props.isShadowPlaying && props.shadowActiveKey === key) ||
    props.shadowPendingKey === key ||
    pendingPreviewKey.value === key;
  if (sameOwnedPreview && lastPreviewedLineId.value === lineId) {
    stopOwnedPreview();
    return;
  }
  if (sameOwnedPreview) {
    stopOwnedPreview();
  }

  pendingPreviewKey.value = key;
  lastPreviewedBlockId.value = blockId;
  lastPreviewedLineId.value = lineId;
  startPreviewProbeTimeout(key);
  try {
    props.playSingleLine(range.startSec, range.endSec, key);
  } catch {
    clearPendingPreviewOwnership();
    props.stopShadowReading();
  }
}

watch([() => props.shadowPendingKey, () => props.shadowActiveKey, () => props.isShadowPlaying], ([nextPendingKey]) => {
  const localKey = pendingPreviewKey.value;
  if (localKey !== null && nextPendingKey !== localKey) {
    clearPendingPreviewOwnership();
  }
});

watch([() => props.shadowPendingKey, () => props.shadowActiveKey], ([pendingKey, activeKey]) => {
  const lastBlockId = lastPreviewedBlockId.value;
  if (!lastBlockId) {
    return;
  }
  const ownKey = grammarBlockPreviewKey(lastBlockId);
  if ((pendingKey !== '' && pendingKey !== ownKey) || (activeKey !== '' && activeKey !== ownKey)) {
    lastPreviewedBlockId.value = null;
  }
});

/**
 * 分析身份变化 = 换歌 / 换分析文件 / ready ↔ 非 ready。
 *
 * 同曲恢复原详情与块；换曲保留「一级列表 / 详情」视图态，并在详情态落到目标曲目的第 1 段。
 * 结果被清空（identity=null）时只清面板内状态，**不覆盖快照** —— 否则关闭播放面板或加载中
 * 会把刚才的详情态冲掉。
 */
function applyIdentityView(identity: string | null) {
  if (!identity) {
    resetToOverview();
    return;
  }
  const snapshot = readGrammarPanelView(identity);
  stopOwnedPreview();
  lastPreviewedBlockId.value = null;
  lastPreviewedLineId.value = null;
  view.value = snapshot.view;
  focusDetailHeadingOnMount.value = false;
  if (snapshot.view === 'detail') {
    if (snapshot.blockId !== null) {
      selectedBlockId.value = snapshot.blockId;
      lastViewedBlockId.value = snapshot.blockId;
      if (sections.value.length > 0) {
        pendingRestorePlaybackSync.value = false;
        syncDetailToActivePlaybackBlock();
      } else {
        pendingRestorePlaybackSync.value = true;
      }
    } else {
      pendingRestorePlaybackSync.value = false;
      const firstBlockId = sections.value[0]?.block.block.blockId ?? null;
      selectedBlockId.value = firstBlockId;
      lastViewedBlockId.value = firstBlockId;
    }
  } else {
    selectedBlockId.value = null;
    lastViewedBlockId.value = null;
    pendingRestorePlaybackSync.value = false;
  }
}

watch(selectedBlockId, (blockId) => {
  if (blockId) {
    lastViewedBlockId.value = blockId;
  }
});

watch(analysisIdentity, applyIdentityView);
watch(analysis, (nextAnalysis, previousAnalysis) => {
  // 首次载入（previous=null）不重置；跨曲切换时若停留在详情态则直接切到目标曲目的第 1 段。
  if (previousAnalysis && nextAnalysis && nextAnalysis !== previousAnalysis) {
    if (view.value === 'detail' && sections.value.length > 0) {
      stopOwnedPreview();
      lastPreviewedBlockId.value = null;
      lastPreviewedLineId.value = null;
      focusDetailHeadingOnMount.value = false;
      pendingRestorePlaybackSync.value = false;
      const firstBlockId = sections.value[0].block.block.blockId;
      selectedBlockId.value = firstBlockId;
      lastViewedBlockId.value = firstBlockId;
    } else {
      resetToOverview();
    }
  }
});
watch(panelState, (nextState) => {
  if (nextState !== 'ready') {
    resetToOverview();
  }
});
watch(panelState, (nextState, previousState) => {
  if (nextState === 'ready' && previousState !== 'ready') {
    applyIdentityView(analysisIdentity.value);
  }
});

// 浏览位置落快照：无身份或非 ready（结果被清空 / 加载中）时不写，保留上一次详情态快照。
watch([view, selectedBlockId, analysisIdentity], () => {
  const identity = analysisIdentity.value;
  if (!identity || panelState.value !== 'ready') {
    return;
  }
  writeGrammarPanelView(identity, view.value, selectedBlockId.value);
});

// 恢复的块 id 在当前分析里不存在时，在详情态回落第 1 段，避免空详情。
watch(
  [sections, selectedBlock],
  () => {
    if (sections.value.length > 0 && view.value === 'detail' && !selectedBlock.value) {
      selectedBlockId.value = sections.value[0].block.block.blockId;
    }
  },
  { immediate: true }
);

onBeforeUnmount(stopOwnedPreview);
onBeforeUnmount(() => {
  emit('detail-context-change', null);
});

function openActiveBlockDetail(): boolean {
  if (sections.value.length === 0) {
    return false;
  }
  const sectionIds = sections.value.map((entry) => entry.block.block.blockId);
  const targetBlockId =
    resolvePlaybackFollowedBlockId(activeSectionBlockIds.value, lastViewedBlockId.value, sectionIds) ??
    lastViewedBlockId.value ??
    sections.value[0].block.block.blockId;
  stopOwnedPreview();
  lastPreviewedLineId.value = null;
  pendingRestorePlaybackSync.value = false;
  focusDetailHeadingOnMount.value = false;
  selectedBlockId.value = targetBlockId;
  view.value = 'detail';
  return true;
}

defineExpose({
  playLine: (lineId: string) => {
    const targetBlockId = tokenizationTargetBlock.value?.block.blockId;
    if (!targetBlockId) {
      return;
    }
    playBlockLine(targetBlockId, lineId);
  },
  openActiveBlockDetail
});
</script>

<style scoped>
.grammar-sidecar-panel {
  container-type: inline-size;
}
</style>
