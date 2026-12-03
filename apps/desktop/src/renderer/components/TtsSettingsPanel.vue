<template>
  <div class="space-y-5">
    <p v-if="engineError" class="text-xs text-[var(--ok-danger)]" role="alert">{{ engineError }}</p>
    <p v-else-if="notice" class="text-xs text-[var(--ok-text-secondary)]" role="status">{{ notice }}</p>

    <!-- ── 语言 ── -->
    <div>
      <h4 class="mb-2 text-[13px] font-medium text-[var(--ok-text-secondary)]">{{ t('tts.languageTitle') }}</h4>
      <div
        class="inline-flex items-center rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
        role="group"
        :aria-label="t('tts.languageGroupAria')"
      >
        <button
          v-for="option in languageOptions"
          :key="option.value"
          type="button"
          class="inline-flex h-7 cursor-pointer items-center rounded-[5px] px-3 text-[13px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
          :class="
            activeLanguage === option.value
              ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
              : 'text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)]'
          "
          :aria-pressed="activeLanguage === option.value"
          @click="onSelectLanguage(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>

    <!-- ── 引擎 ── -->
    <div>
      <h4 class="mb-2 text-[13px] font-medium text-[var(--ok-text-secondary)]">{{ t('tts.engineTitle') }}</h4>

      <!-- 两个互斥选项不值得各占一张整行卡片：分段控件 + 当前项细节一行。 -->
      <div
        class="inline-flex max-w-full items-center rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
        role="group"
        :aria-label="t('tts.engineGroupAria')"
      >
        <label
          v-for="row in engineRows"
          :key="row.id"
          class="relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 text-[13px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
          :class="
            row.active
              ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
              : 'text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)]'
          "
        >
          <input
            type="radio"
            class="sr-only"
            name="tts-engine"
            :value="row.id"
            :checked="row.active"
            :disabled="isSwitchingEngine"
            @change="onSelectEngine(row.id)"
          />
          <span class="min-w-0 truncate">{{ row.label }}</span>
          <!-- 在线引擎没有「连接」这回事，状态只留给按端口连接的 VOICEVOX。 -->
          <span
            v-if="row.id === 'voicevox'"
            class="inline-flex shrink-0 items-center gap-1 text-[11px]"
            :class="row.online ? 'text-[var(--ok-text-secondary)]' : 'text-[var(--ok-text-muted)]'"
          >
            <span
              class="size-1.5 rounded-full"
              :class="row.online ? 'bg-[var(--ok-brand)]' : 'bg-[var(--ok-text-disabled)]'"
              aria-hidden="true"
            />
            {{ row.stateLabel }}
          </span>
        </label>
      </div>

      <!-- VOICEVOX：主机固定、端口可改；启动客户端或改端口后点「检测」重连。 -->
      <template v-if="activeRow.id === 'voicevox'">
        <div class="mt-3 flex items-center gap-1.5">
          <span class="shrink-0 text-xs tabular-nums text-[var(--ok-text-secondary)]">127.0.0.1:</span>
          <input
            id="tts-engine-port"
            v-model="portDraft"
            class="h-8 w-[88px] min-w-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-[14px] text-[var(--ok-text-primary)] tabular-nums outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
            inputmode="numeric"
            placeholder="50021"
            spellcheck="false"
            :aria-label="t('tts.portAria')"
            :aria-invalid="portError ? 'true' : undefined"
            @keydown.enter.prevent="onDetect"
          />
          <button
            class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
            :disabled="isChecking"
            @click="onDetect"
          >
            <LoaderCircle v-if="isChecking" class="size-3.5 animate-spin" aria-hidden="true" />
            <RefreshCw v-else class="size-3.5" aria-hidden="true" />
            {{ isChecking ? t('tts.checking') : t('tts.detect') }}
          </button>
        </div>
        <p v-if="portError" class="mt-1.5 text-xs text-[var(--ok-danger)]" role="alert">{{ portError }}</p>
        <p v-if="!activeRow.online" class="mt-1.5 text-xs text-[var(--ok-text-secondary)]">
          {{ t('tts.startVoicevoxHint') }}
        </p>
        <p class="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--ok-text-muted)]">
          <a
            class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[var(--ok-brand-text)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)]"
            href="https://voicevox.hiroshiba.jp/"
            target="_blank"
            rel="noreferrer"
          >
            <Globe class="size-3.5" aria-hidden="true" />
            {{ t('tts.voicevoxHome') }}
          </a>
          <span aria-hidden="true">·</span>
          <a
            class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[var(--ok-brand-text)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)]"
            href="https://github.com/VOICEVOX/voicevox"
            target="_blank"
            rel="noreferrer"
          >
            <GitBranch class="size-3.5" aria-hidden="true" />
            GitHub
          </a>
        </p>
      </template>

      <!-- edge：零配置在线端点，没有端口、密钥或可检测的连接。 -->
      <p v-else class="mt-3 max-w-[520px] text-xs leading-relaxed text-[var(--ok-text-muted)]">
        {{ t('tts.edgeOnlineNote', { language: languageLabel(activeLanguage) }) }}
      </p>
    </div>

    <!-- ── 声音 / 语速 / 缓存：三行同类设置共用一列，不再各自套标题 ── -->
    <div class="divide-y divide-[var(--ok-divider)]">
      <!-- 声音：VOICEVOX 声音多到需要搜索，搜索放在弹层内部；edge 声音用普通下拉。 -->
      <div class="flex items-center justify-between gap-6 py-3 first:pt-0">
        <div class="min-w-0">
          <p class="text-[14px] text-[var(--ok-text-primary)]">{{ t('tts.voiceTitle') }}</p>
          <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">{{ voiceHint }}</p>
        </div>
        <TtsVoicePicker
          v-if="currentEngineId === 'voicevox' || activeLanguage === 'en'"
          :voices="engineVoices"
          :model-value="effectiveVoiceId"
          :disabled="engineVoices.length === 0"
          :placeholder="voiceSelectPlaceholder"
          :search-placeholder="currentEngineId === 'voicevox' ? t('tts.searchRoleStyle') : t('tts.searchLangVoice')"
          :aria-label="t('tts.voiceAria')"
          @update:model-value="onVoiceChange"
        />
        <Select
          v-else
          class="shrink-0"
          :model-value="effectiveVoiceId"
          :disabled="engineVoices.length === 0"
          @update:model-value="onVoiceChange"
        >
          <SelectTrigger class="w-[220px] justify-between" :aria-label="t('tts.voiceAria')">
            <SelectValue :placeholder="voiceSelectPlaceholder" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="voice in engineVoices" :key="voice.id" :value="voice.id">
              {{ voice.name }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div class="flex items-center justify-between gap-6 py-3">
        <div class="min-w-0">
          <p class="text-[14px] text-[var(--ok-text-primary)]">{{ t('tts.speedTitle') }}</p>
        </div>
        <div class="flex shrink-0 items-center gap-3">
          <Slider
            :model-value="[speedDraft]"
            :min="0.5"
            :max="2"
            :step="0.05"
            class="w-40"
            :aria-label="t('tts.speedAria', { speed: speedDraft.toFixed(2) })"
            @update:model-value="(v) => onSpeedInput(v?.[0] ?? speedDraft)"
          />
          <span class="w-12 text-right text-xs tabular-nums text-[var(--ok-text-muted)]">
            {{ speedDraft.toFixed(2) }}x
          </span>
        </div>
      </div>

      <div class="flex items-center justify-between gap-6 py-3">
        <div class="min-w-0">
          <p class="text-[14px] text-[var(--ok-text-primary)]">{{ t('tts.cacheTitle') }}</p>
          <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">{{ t('tts.cacheDesc') }}</p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <span v-if="cacheClearedCount !== null" class="text-xs text-[var(--ok-text-muted)] tabular-nums">
            {{ t('tts.cacheClearedCount', { count: cacheClearedCount }) }}
          </span>
          <button
            class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
            :disabled="isClearingCache"
            @click="clearCache"
          >
            <Trash2 class="size-3.5" aria-hidden="true" />
            {{ t('tts.clearCacheButton') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { GitBranch, Globe, LoaderCircle, RefreshCw, Trash2 } from '@lucide/vue';

import {
  TTS_LANGUAGES,
  type TtsEngineId,
  type TtsLanguage,
  type TtsSettings,
  type TtsSettingsPatch,
  type TtsVoice
} from '@shared/types/tts.js';
import TtsVoicePicker from './TtsVoicePicker.vue';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Slider } from './ui/slider';
import { ttsEngineLabel, useTtsEngine } from '../composables/useTtsEngine.js';
import { useTtsPlayer } from '../composables/useTtsPlayer.js';
import { languageLabel } from '../utils/displayLabels.js';

/**
 * 设置页「语音合成」section 的内容面板。
 *
 * 分工：engines / 连接状态 / 声音 / 缓存的**运行时数据**自持（useTtsEngine，与
 * DictionaryManager / TokenizerDictionaryPanel 对设置页子面板的既有模式一致）；
 * TTS **设置本体**（engineId / voiceByEngine / speed / voicevox.port）归 useSettings
 * 所有，经 `settings` prop 进来、`onSaveTtsSettings` 回写（patch 语义，服务端回包为最新值）。
 *
 * 两个引擎（ADR-0058）：VOICEVOX 是本地纯客户端（端口 + 检测，不代启动引擎、不探测
 * 安装路径、不管理角色模型）；edge-tts 是零安装在线端点（没有端口与 key，也没有可
 * 手动检测的连接）。同一时刻只有一个当前引擎：引擎行单选即切换、立即落盘，
 * 声音按引擎各自记忆（`voiceByEngine`）。
 */

interface Props {
  settings: TtsSettings;
  onSaveTtsSettings: (patch: TtsSettingsPatch) => Promise<boolean>;
}

const props = defineProps<Props>();

const { t } = useI18n();

const activeLanguage = ref<TtsLanguage>('ja');
const languageOptions = computed(() => TTS_LANGUAGES.map((value) => ({ value, label: languageLabel(value) })));
const currentLanguageSettings = computed(() => props.settings.languages[activeLanguage.value]);

const {
  engines,
  status,
  voices,
  error: engineError,
  notice,
  isChecking,
  isClearingCache,
  cacheClearedCount,
  loadAll,
  clearCache
} = useTtsEngine(activeLanguage);

const ttsPlayer = useTtsPlayer();

// 设置页在 KeepAlive 子树里：每次回到设置页都静默重取一次，
// 替代 edge-tts 已移除的手动「检测」（网络恢复后声音列表会自己回来）。
onActivated(() => {
  void loadAll();
});

// ── 引擎行 ───────────────────────────────────────────────────────────────────

/** 每种语言的引擎展示顺序：默认在线 edge 在前、本地 VOICEVOX 在后。 */
const ENGINE_ORDER_BY_LANGUAGE: Record<TtsLanguage, readonly TtsEngineId[]> = {
  ja: ['edge', 'voicevox'],
  en: ['edge'],
  zh: ['edge'],
  ko: ['edge']
};

/** 切换引擎正在落盘：期间禁用单选，避免连点把请求排成一串。 */
const isSwitchingEngine = ref(false);

const engineRows = computed(() =>
  ENGINE_ORDER_BY_LANGUAGE[activeLanguage.value].map((id) => {
    const summary = engines.value.find((engine) => engine.id === id) ?? null;
    const active = currentLanguageSettings.value.engineId === id;
    // 当前引擎以 `/api/tts/status` 为准（它反映端口改过之后的最新探测）；
    // 非当前引擎只有清单里的状态可用。
    const state = (active ? status.value?.state : undefined) ?? summary?.state ?? 'offline';
    const online = state === 'online';
    return {
      id,
      label: summary?.label ?? ttsEngineLabel(id, activeLanguage.value),
      active,
      online,
      stateLabel: online ? t('tts.connected') : t('tts.disconnected')
    };
  })
);

const activeRow = computed(
  () =>
    engineRows.value.find((row) => row.active) ??
    engineRows.value[0] ?? {
      id: currentLanguageSettings.value.engineId,
      label: ttsEngineLabel(currentLanguageSettings.value.engineId, activeLanguage.value),
      active: true,
      online: false,
      stateLabel: t('tts.disconnected')
    }
);

const onSelectLanguage = async (language: TtsLanguage): Promise<void> => {
  if (language === activeLanguage.value) {
    return;
  }
  activeLanguage.value = language;
  portError.value = '';
  // 切换 Tab 后旧语言的 voices/status 不再属于当前语言，先清掉避免短暂错配。
  voices.value = [];
  status.value = null;
  engines.value = [];
  notice.value = '';
  await loadAll();
  await ttsPlayer.refreshEngineState(language);
};

// ── VOICEVOX 端口 + 检测 ────────────────────────────────────────────────────

const portDraft = ref(String(props.settings.voicevox.port));
watch(
  () => props.settings.voicevox.port,
  (value) => {
    portDraft.value = String(value);
  }
);

const portError = ref('');

/**
 * VOICEVOX「检测」= 真的重新请求：端口有改动先落盘（`POST /api/settings/tts`），
 * 再重拉 engines / status / voices，最后同步朗读按钮的置灰状态（按语言）。
 * 连不上不是错误路径（本地引擎没启动是常态），由徽标与下方引导文案表达。
 */
const onDetect = async (): Promise<void> => {
  const port = Number(portDraft.value.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    portError.value = t('tts.portError');
    return;
  }
  portError.value = '';
  if (port !== props.settings.voicevox.port) {
    const saved = await props.onSaveTtsSettings({ voicevox: { port } });
    if (!saved) {
      return;
    }
  }
  await loadAll({ feedback: true, feedbackEngineId: 'voicevox' });
  await ttsPlayer.refreshEngineState('ja');
};

/**
 * 单选 = 切换当前引擎：先落盘 `engineId`（失败就保持原选择），再重拉当前引擎的
 * status / voices 并同步朗读按钮置灰态。
 */
const onSelectEngine = async (id: TtsEngineId): Promise<void> => {
  if (id === currentLanguageSettings.value.engineId || isSwitchingEngine.value) {
    return;
  }
  isSwitchingEngine.value = true;
  try {
    const saved = await props.onSaveTtsSettings({
      languages: { [activeLanguage.value]: { engineId: id } }
    });
    if (!saved) {
      return;
    }
    await loadAll();
    await ttsPlayer.refreshEngineState(activeLanguage.value);
  } finally {
    isSwitchingEngine.value = false;
  }
};

// ── 声音：随当前引擎（搜索与分组在选择器内）──────────────────────────────────

const currentEngineId = computed<TtsEngineId>(() => currentLanguageSettings.value.engineId);

/**
 * 只认当前引擎的声音：切换引擎后 `voices` 可能还留着上一条回包（loadAll 尚未回来），
 * 用 `TtsVoice.engineId` 过滤比「等下一次刷新」稳。
 */
const engineVoices = computed<TtsVoice[]>(() =>
  voices.value.filter((voice) => voice.engineId === currentEngineId.value)
);

/** 已保存的声音；不存在于当前引擎清单时（换了端口 / 声音被移除）不认。 */
const storedVoiceId = computed(() => currentLanguageSettings.value.voiceByEngine[currentEngineId.value] ?? '');

/**
 * 下拉的回显值：已保存的声音存在就用它，否则回落第一个声音
 * （与主进程合成时的回落口径一致；不主动落盘，用户选了才写）。
 */
const effectiveVoiceId = computed(() => {
  const stored = storedVoiceId.value;
  if (stored && engineVoices.value.some((voice) => voice.id === stored)) {
    return stored;
  }
  if (activeLanguage.value === 'en') {
    return (
      engineVoices.value.find((voice) => voice.id === 'en-US-AriaNeural')?.id ??
      engineVoices.value.find((voice) => voice.group === 'en-US')?.id ??
      engineVoices.value[0]?.id ??
      ''
    );
  }
  return engineVoices.value[0]?.id ?? '';
});

/** 触发框占位：离线与「已连接但没取到声音」是两种不同的空，不能共用一句。 */
const voiceSelectPlaceholder = computed(() => {
  if (!activeRow.value.online) {
    return t('tts.voiceOfflinePlaceholder');
  }
  return engineVoices.value.length === 0 ? t('tts.voiceEmptyPlaceholder') : t('tts.voiceSelectPlaceholder');
});

const voiceHint = computed(() => {
  const engineId = currentEngineId.value;
  const language = languageLabel(activeLanguage.value);
  if (!activeRow.value.online) {
    return engineId === 'edge' ? t('tts.hintOfflineEdge', { language }) : t('tts.hintOfflineVoicevox');
  }
  if (engineVoices.value.length === 0) {
    return engineId === 'edge' ? t('tts.hintEmptyEdge') : t('tts.hintEmptyVoicevox');
  }
  return engineId === 'edge'
    ? t('tts.hintCountEdge', { count: engineVoices.value.length, language })
    : t('tts.hintCountVoicevox', { count: engineVoices.value.length });
});

const onVoiceChange = (value: unknown) => {
  const id = String(value ?? '');
  if (!id || id === storedVoiceId.value) {
    return;
  }
  // 只发当前引擎的槽位：服务端对 voiceByEngine 按字段浅合并，不必回传整份映射。
  const patch: TtsSettingsPatch =
    currentEngineId.value === 'edge'
      ? { languages: { [activeLanguage.value]: { voiceByEngine: { edge: id } } } }
      : { languages: { [activeLanguage.value]: { voiceByEngine: { voicevox: id } } } };
  void props.onSaveTtsSettings(patch);
};

// ── 语速：拖动实时显示，300ms 防抖后落盘（实时存 /api/settings/tts）─────────────

const speedDraft = ref(currentLanguageSettings.value.speed);
watch(
  () => currentLanguageSettings.value.speed,
  (value) => {
    speedDraft.value = value;
  }
);

let speedSaveTimer: number | null = null;

const onSpeedInput = (value: number): void => {
  if (!Number.isFinite(value)) {
    return;
  }
  speedDraft.value = Math.min(2.0, Math.max(0.5, value));
  const saveLanguage = activeLanguage.value;
  const saveSpeed = speedDraft.value;
  if (speedSaveTimer !== null) {
    window.clearTimeout(speedSaveTimer);
  }
  speedSaveTimer = window.setTimeout(() => {
    speedSaveTimer = null;
    void props.onSaveTtsSettings({
      languages: { [saveLanguage]: { speed: saveSpeed } }
    });
  }, 300);
};

onUnmounted(() => {
  if (speedSaveTimer !== null) {
    window.clearTimeout(speedSaveTimer);
    speedSaveTimer = null;
  }
});
</script>
