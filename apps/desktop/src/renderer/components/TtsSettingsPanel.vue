<template>
  <div class="space-y-5">
    <p v-if="engineError" class="text-xs text-[var(--ok-danger)]" role="alert">{{ engineError }}</p>
    <p v-else-if="notice" class="text-xs text-[var(--ok-text-secondary)]" role="status">{{ notice }}</p>

    <!-- ── 引擎 ── -->
    <div>
      <div class="mb-1.5 flex items-center justify-between gap-3">
        <h4 class="text-xs font-medium text-[var(--ok-text-secondary)]">VOICEVOX 引擎</h4>
        <span
          class="shrink-0 rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none"
          :class="
            status?.state === 'online'
              ? 'bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
              : 'bg-[var(--ok-surface-3)] text-[var(--ok-text-secondary)]'
          "
        >
          {{ stateLabel }}
        </span>
      </div>

      <p class="text-xs leading-relaxed text-[var(--ok-text-muted)]">
        {{ stateDescription }}
      </p>

      <!-- 引擎路径：手填优先，留空 = 自动探测（注册表 → 默认路径） -->
      <div class="mt-3 max-w-[520px]">
        <label class="mb-1.5 block text-xs text-[var(--ok-text-muted)]" for="tts-engine-path">引擎路径（手填）</label>
        <div class="flex gap-2">
          <div class="relative min-w-0 flex-1">
            <input
              id="tts-engine-path"
              v-model="enginePathDraft"
              class="h-9 w-full min-w-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="留空则自动探测（如 D:\VOICEVOX\vv-engine\run.exe）"
              spellcheck="false"
            />
            <ClearInputButton v-if="enginePathDraft" label="清空引擎路径" @clear="enginePathDraft = ''" />
          </div>
          <button
            class="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
            :disabled="enginePathDraft === enginePath"
            @click="onSaveEnginePath"
          >
            保存
          </button>
        </div>
        <p
          v-if="status?.enginePath"
          class="mt-1.5 truncate text-xs text-[var(--ok-text-muted)]"
          :title="status.enginePath"
        >
          当前解析：{{ status.enginePath }}（{{ enginePathSourceLabel }}）
        </p>
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-2">
        <button
          v-if="status?.state === 'offline'"
          class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
          :disabled="isStartingEngine"
          @click="onStartEngine"
        >
          <LoaderCircle v-if="isStartingEngine" class="size-3.5 animate-spin" aria-hidden="true" />
          <Play v-else class="size-3.5" aria-hidden="true" />
          {{ isStartingEngine ? '启动中…' : '启动引擎' }}
        </button>
        <a
          class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)]"
          href="https://github.com/VOICEVOX/voicevox/releases"
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink class="size-3.5" aria-hidden="true" />
          下载 VOICEVOX
        </a>
      </div>
    </div>

    <!-- ── 角色与语速 ── -->
    <div>
      <h4 class="mb-3 text-xs font-medium text-[var(--ok-text-secondary)]">角色与语速</h4>
      <div class="space-y-4">
        <div class="flex items-center justify-between gap-6">
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">角色</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              {{ status?.state === 'online' ? '本应用固定使用ノーマル风格。' : '引擎在线后可选。' }}
            </p>
          </div>
          <Select
            class="shrink-0"
            :model-value="effectiveVoiceId"
            :disabled="status?.state !== 'online' || voices.length === 0"
            @update:model-value="(v) => onSaveTtsSettings({ voiceId: String(v) })"
          >
            <SelectTrigger class="w-[200px] justify-between" aria-label="TTS 角色">
              <SelectValue placeholder="未连接引擎" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="voice in voices" :key="voice.id" :value="voice.id">
                {{ voice.name }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div class="flex items-center justify-between gap-6">
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">语速</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">只作用于朗读；音量另见『音量补偿』。</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <input
              :value="speedDraft"
              type="range"
              min="0.5"
              max="2.0"
              step="0.05"
              class="w-40 accent-[var(--ok-brand)]"
              :aria-label="`朗读语速 ${speedDraft.toFixed(2)} 倍`"
              @input="(e) => onSpeedInput(Number((e.target as HTMLInputElement).value))"
            />
            <span class="w-12 text-right text-xs tabular-nums text-[var(--ok-text-muted)]">
              {{ speedDraft.toFixed(2) }}x
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- ── 角色模型 ── -->
    <div>
      <div class="mb-1.5 flex items-center justify-between gap-3">
        <div class="flex items-center gap-0">
          <h4 class="text-xs font-medium text-[var(--ok-text-secondary)]">角色模型</h4>
          <div class="group relative shrink-0">
            <button
              type="button"
              class="grid size-6 place-items-center rounded-md text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="角色模型说明"
              aria-describedby="tts-model-help"
            >
              <Info class="size-3.5" aria-hidden="true" />
            </button>
            <div
              id="tts-model-help"
              role="tooltip"
              class="pointer-events-none absolute top-full left-0 z-50 mt-2 hidden w-[260px] rounded-lg border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-2.5 text-xs leading-relaxed text-[var(--ok-text-secondary)] shadow-[0_4px_14px_rgba(0,0,0,0.28)] group-hover:block group-focus-within:block"
            >
              语音模型决定可用角色；安装或导入后需要重启引擎才生效。官方清单按引擎 CORE 版本匹配（release tag 即 CORE
              版本号）——
              装错配模型会让引擎角色枚举直接不可用。本地已有的模型不会被覆盖下载（引擎自带模型与官方仓库文件可能来自不同构建，属正常现象）。
              官方映射表未覆盖的模型不显示角色名，回退为通用文案。
            </div>
          </div>
        </div>
        <span class="shrink-0 text-xs text-[var(--ok-text-muted)] tabular-nums">{{ manifestMetaLabel }}</span>
      </div>

      <p v-if="models" class="text-xs leading-relaxed text-[var(--ok-text-muted)]">{{ summaryText }}</p>
      <p v-else-if="isLoadingModels" class="py-1 text-xs text-[var(--ok-text-muted)]">加载模型清单中…</p>
      <p v-if="manifestFallbackWarning" class="mt-1 text-xs leading-relaxed text-[var(--ok-danger)]" role="alert">
        {{ manifestFallbackWarning }}
      </p>
      <!-- core 版本未知（引擎离线）→ 清单只能按 latest 展示，无法核对兼容性：
           下载整体禁用（把已知的炸引擎路径递给用户不行），启动引擎后自动解禁。 -->
      <p v-if="downloadGate.reason" class="mt-1 text-xs leading-relaxed text-[var(--ok-text-secondary)]" role="status">
        下载已禁用：{{ downloadGate.reason }}
      </p>

      <!-- 安装完成提示 + 代为重启 -->
      <div
        v-if="pendingRestartName"
        class="mt-2 flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
        role="status"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
        <p class="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ok-text-secondary)]">
          「{{ pendingRestartName }}」已安装，重启引擎后生效。
        </p>
        <button
          class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
          :disabled="isRestartingEngine"
          @click="restartEngine"
        >
          <RefreshCw class="size-3" aria-hidden="true" :class="{ 'animate-spin': isRestartingEngine }" />
          代为重启
        </button>
      </div>

      <!-- 重启后健康检查结果：自动回滚成功（模型与引擎 core 不兼容） -->
      <div
        v-if="lastRestartOutcome?.result === 'rolled_back'"
        class="mt-2 flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
        role="status"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
        <div class="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ok-text-secondary)]">
          <p>
            「{{ lastRestartOutcome.model }}」与引擎 core 版本不兼容（重启后角色枚举异常），已自动移出并重启引擎恢复。
          </p>
          <p v-if="lastRestartOutcome.quarantinePath" class="mt-1 break-all text-[var(--ok-text-muted)]">
            隔离位置（文件保留，可自行排查）：{{ lastRestartOutcome.quarantinePath }}
          </p>
        </div>
      </div>

      <!-- 重启后健康检查失败且回滚无效：需要用户手动处理 -->
      <div
        v-else-if="lastRestartOutcome?.result === 'engine_broken'"
        class="mt-2 flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
        role="alert"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-danger)]" aria-hidden="true" />
        <div class="min-w-0 flex-1 text-xs leading-relaxed">
          <p class="text-[var(--ok-danger)]">
            引擎角色枚举（/speakers）异常{{
              lastRestartOutcome.model ? `，且移出「${lastRestartOutcome.model}」后仍未恢复` : ''
            }}，需要手动处理。
          </p>
          <p v-if="lastRestartOutcome.modelDir" class="mt-1 break-all text-[var(--ok-text-muted)]">
            引擎 model 目录：{{ lastRestartOutcome.modelDir }}
          </p>
          <p v-if="lastRestartOutcome.quarantinePath" class="break-all text-[var(--ok-text-muted)]">
            已隔离文件：{{ lastRestartOutcome.quarantinePath }}
          </p>
          <p v-if="lastRestartOutcome.reason" class="mt-1 break-all text-[var(--ok-text-muted)]">
            原因：{{ lastRestartOutcome.reason }}
          </p>
        </div>
      </div>

      <!-- 用户自启引擎：无法代验证，提供「回滚该模型」的自救入口 -->
      <div
        v-else-if="rollbackTargetName"
        class="mt-2 flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
        <p class="min-w-0 flex-1 text-xs leading-relaxed text-[var(--ok-text-secondary)]">
          重启后若角色列表异常（引擎 /speakers 报错），可回滚「{{
            rollbackTargetName
          }}」：移入隔离目录并保留，便于排查。
        </p>
        <button
          class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
          :disabled="isRollingBack"
          :aria-label="`回滚模型 ${rollbackTargetName}`"
          @click="onRollbackModel"
        >
          <FolderInput class="size-3" aria-hidden="true" />
          {{ isRollingBack ? '回滚中…' : '回滚该模型' }}
        </button>
      </div>

      <p v-if="models?.error" class="mt-2 text-xs text-[var(--ok-text-muted)]">
        官方清单拉取失败：{{ models.error }}（本地已安装的模型不受影响）
      </p>
      <ul v-if="missingModelsList.length > 0" class="mt-2 divide-y divide-[var(--ok-divider)]">
        <li v-for="model in missingModelsList" :key="model.name" class="flex items-start gap-3 py-2">
          <PackageOpen class="mt-0.5 size-4 shrink-0 text-[var(--ok-text-disabled)]" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="text-[13px] text-[var(--ok-text-primary)]">{{ missingModelLabel(model) }}</p>
            <p v-if="missingModelHint(model)" class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              {{ missingModelHint(model) }}
            </p>

            <!-- 该项正在下载：阶段 + 进度条（进度条不是动作，沿用既有 token） -->
            <div v-if="isModelInstalling(model.name)" class="mt-1.5">
              <div class="h-1 w-full max-w-[280px] overflow-hidden rounded-full bg-[var(--ok-surface-3)]">
                <div
                  class="h-full rounded-full bg-[var(--ok-brand)] transition-[width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
                  :style="{ width: `${installProgressWidth}%` }"
                />
              </div>
              <p class="mt-1 text-xs text-[var(--ok-text-muted)] tabular-nums">{{ installProgressText }}</p>
            </div>
            <p v-else-if="installErrorFor(model.name)" class="mt-1 text-xs text-[var(--ok-danger)]">
              {{ installErrorFor(model.name) }}
            </p>
          </div>

          <button
            class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
            :disabled="isInstalling || !downloadGate.allowed"
            :title="downloadGate.reason ?? undefined"
            :aria-label="`下载模型包 ${missingModelLabel(model)}`"
            @click="installModel(model.name)"
          >
            <Download class="size-3.5" aria-hidden="true" />
            {{ model.sizeBytes > 0 ? `下载 ${formatSize(model.sizeBytes)}` : '下载' }}
          </button>
        </li>
      </ul>
      <p
        v-else-if="models && !models.error && status?.state !== 'not_installed'"
        class="mt-2 text-xs text-[var(--ok-text-muted)]"
      >
        {{ modelsEmptyStateText(models.manifestTag) }}
      </p>

      <div v-if="models && models.models.length > 0" class="mt-2">
        <button
          type="button"
          class="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)]"
          :aria-expanded="diagnosticsOpen"
          aria-controls="tts-model-diagnostics"
          @click="diagnosticsOpen = !diagnosticsOpen"
        >
          <ChevronDown
            class="size-3.5 transition-transform duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
            :class="{ 'rotate-180': diagnosticsOpen }"
            aria-hidden="true"
          />
          模型明细（诊断）
        </button>

        <ul
          v-if="models"
          v-show="diagnosticsOpen"
          id="tts-model-diagnostics"
          class="mt-1 divide-y divide-[var(--ok-divider)]"
        >
          <li v-for="model in models.models" :key="model.name" class="flex items-start gap-3 py-2">
            <PackageOpen
              class="mt-0.5 size-4 shrink-0"
              :class="model.state === 'installed' ? 'text-[var(--ok-text-muted)]' : 'text-[var(--ok-text-disabled)]'"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  class="text-[13px] tabular-nums"
                  :class="
                    model.state === 'missing' ? 'text-[var(--ok-text-disabled)]' : 'text-[var(--ok-text-primary)]'
                  "
                >
                  {{ model.name }}
                </span>
                <span
                  class="rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none"
                  :class="modelStateBadgeClass(model.state)"
                >
                  {{ modelStateLabel(model.state) }}
                </span>
              </div>
              <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
                {{ diagnosticsCharacterLabel(model)
                }}<template v-if="model.sizeBytes > 0"> · {{ formatSize(model.sizeBytes) }}</template>
              </p>
            </div>
          </li>
        </ul>
      </div>

      <div class="mt-2">
        <button
          class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
          :disabled="isImporting || isInstalling"
          @click="importModel"
        >
          <FolderInput class="size-3.5" aria-hidden="true" />
          {{ isImporting ? '导入中…' : '导入本地模型' }}
        </button>
      </div>
    </div>

    <!-- ── 合成缓存 ── -->
    <div class="flex items-center justify-between gap-6">
      <div class="min-w-0">
        <p class="text-[13px] text-[var(--ok-text-primary)]">合成缓存</p>
        <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
          朗读过的文本按角色/语速缓存为音频文件；清空后下次朗读重新合成。
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span v-if="cacheClearedCount !== null" class="text-xs text-[var(--ok-text-muted)] tabular-nums">
          已清空 {{ cacheClearedCount }} 个
        </span>
        <button
          class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
          :disabled="isClearingCache"
          @click="clearCache"
        >
          <Trash2 class="size-3.5" aria-hidden="true" />
          清空缓存
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  ChevronDown,
  Download,
  ExternalLink,
  FolderInput,
  Info,
  LoaderCircle,
  PackageOpen,
  Play,
  RefreshCw,
  Trash2,
  TriangleAlert
} from '@lucide/vue';

import type { TtsSettingsPatch } from '@shared/types/tts.js';
import { ClearInputButton } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { useTtsEngine } from '../composables/useTtsEngine.js';
import { useTtsPlayer } from '../composables/useTtsPlayer.js';
import { resolveModelDownloadGate, type TtsModelDownloadGate } from '../utils/ttsModelDownload.js';
import {
  diagnosticsCharacterLabel,
  installedModelCount,
  missingModelHint,
  missingModelLabel,
  missingModels,
  modelStateBadgeClass,
  modelStateLabel,
  modelsEmptyStateText,
  roleSummaryText
} from '../utils/ttsModelDisplay.js';

/**
 * 设置页「语音合成」section 的内容面板。
 *
 * 分工：引擎/角色/模型/缓存的**运行时数据**自持（useTtsEngine，与 DictionaryManager /
 * TokenizerDictionaryPanel 对设置页子面板的既有模式一致）；TTS **设置本体**
 * （enginePath / voiceId / speed）归 useSettings 所有，经 props 进来、
 * `onSaveTtsSettings` 回写（patch 语义，服务端回包为最新值）。
 */

interface Props {
  enginePath: string;
  voiceId: string;
  speed: number;
  onSaveTtsSettings: (patch: TtsSettingsPatch) => Promise<boolean>;
}

const props = defineProps<Props>();

const {
  status,
  voices,
  models,
  install,
  isInstalling,
  pendingRestartName,
  isLoadingModels,
  isStartingEngine,
  isRestartingEngine,
  isRollingBack,
  isImporting,
  isClearingCache,
  cacheClearedCount,
  lastRestartOutcome,
  error: engineError,
  notice,
  loadAll,
  loadStatus,
  startEngine,
  installModel,
  importModel,
  restartEngine,
  rollbackModel,
  clearCache
} = useTtsEngine();

const ttsPlayer = useTtsPlayer();

onMounted(() => {
  void loadAll();
});

// ── 引擎状态文案 ─────────────────────────────────────────────────────────────

const stateLabel = computed(() => {
  switch (status.value?.state) {
    case 'online':
      return '在线';
    case 'offline':
      return '未运行';
    case 'not_installed':
      return '未安装';
    default:
      return '检测中…';
  }
});

const stateDescription = computed(() => {
  switch (status.value?.state) {
    case 'online':
      return `引擎运行中（版本 ${status.value?.version ?? '未知'}），朗读按钮可用。`;
    case 'offline':
      return '引擎已安装但未运行；点击「启动引擎」后朗读按钮恢复可用。';
    case 'not_installed':
      return '未检测到 VOICEVOX 引擎；请从官方发布页安装，或在上方手填引擎路径。';
    default:
      return '正在检测引擎状态…';
  }
});

const enginePathSourceLabel = computed(() => {
  switch (status.value?.enginePathSource) {
    case 'manual':
      return '手填';
    case 'registry':
      return '注册表探测';
    case 'default':
      return '默认路径';
    default:
      return '';
  }
});

// ── 引擎路径（手填，保存后重测状态）────────────────────────────────────────────

const enginePathDraft = ref(props.enginePath);
watch(
  () => props.enginePath,
  (value) => {
    enginePathDraft.value = value;
  }
);

const onSaveEnginePath = async () => {
  const saved = await props.onSaveTtsSettings({ enginePath: enginePathDraft.value.trim() });
  if (saved) {
    await loadStatus();
  }
};

// ── 启动引擎：成功后同步朗读按钮的置灰状态（单例 engineOffline）────────────────

const onStartEngine = async () => {
  await startEngine();
  await ttsPlayer.refreshEngineState();
};

// ── 声线：voiceId 空串 = 服务端取第一个角色（下拉回显同一个有效值，不主动落盘）───

const effectiveVoiceId = computed(() => props.voiceId || (voices.value[0]?.id ?? ''));

// ── 语速：拖动实时显示，300ms 防抖后落盘（实时存 /api/settings/tts）─────────────

const speedDraft = ref(props.speed);
watch(
  () => props.speed,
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
  if (speedSaveTimer !== null) {
    window.clearTimeout(speedSaveTimer);
  }
  speedSaveTimer = window.setTimeout(() => {
    speedSaveTimer = null;
    void props.onSaveTtsSettings({ speed: speedDraft.value });
  }, 300);
};

onUnmounted(() => {
  if (speedSaveTimer !== null) {
    window.clearTimeout(speedSaveTimer);
    speedSaveTimer = null;
  }
});

// ── 角色模型清单 ─────────────────────────────────────────────────────────────

/**
 * 主视图只呈现角色摘要 + 缺失包；文件级明细收进诊断折叠。
 * 角色名来自官方 README 生成映射（best-effort），「角色可用数」只认 `/speakers`。
 */
const diagnosticsOpen = ref(false);

const missingModelsList = computed(() => (models.value ? missingModels(models.value.models) : []));

const summaryText = computed(() =>
  roleSummaryText({
    modelCount: models.value ? installedModelCount(models.value.models) : 0,
    voiceCount: status.value?.state === 'online' ? voices.value.length : null,
    engineState: status.value?.state ?? null
  })
);

/** 清单 tag + 匹配来源（core-matched / latest-fallback），完整解释在 Info 浮层。 */
const manifestMetaLabel = computed(() => {
  const payload = models.value;
  if (!payload?.manifestTag) {
    return '';
  }
  const source =
    payload.manifestSource === 'core-matched'
      ? '已匹配'
      : payload.manifestSource === 'latest-fallback'
        ? '回落 latest'
        : '';
  return `清单 ${payload.manifestTag}${source ? ` · ${source}` : ''}`;
});

const manifestFallbackWarning = computed(() => {
  const payload = models.value;
  if (!payload || payload.manifestSource !== 'latest-fallback') {
    return '';
  }
  return payload.engineCoreVersion
    ? `未找到与引擎 core ${payload.engineCoreVersion} 匹配的官方清单，已回落到 latest（${payload.manifestTag ?? '未知 tag'}，可能不兼容）。安装后会自动做角色枚举健康检查，失败将自动移出该模型并恢复。`
    : '引擎离线，无法探测 CORE 版本，清单暂按 latest 展示（可能不兼容）；启动引擎后将按 core 版本重新匹配。';
});

/**
 * 整份清单共用的下载闸门（纯判定在 `utils/ttsModelDownload.ts`，断言见
 * `apps/desktop/tests/tts-model-download.test.mjs`）：判据 `manifestSource` /
 * `engineCoreVersion` 都是清单级的，逐项调用结果一致，state 取可下载态即可。
 * 引擎在线但 tag 404 回落 latest（engineCoreVersion 有值）→ 仍允许（知情选择，
 * 上面的警示文案保留）；引擎离线（engineCoreVersion 为空）→ 禁止。
 * 清单未加载时按「不拦」处理 —— 此时没有下载行可渲染。
 */
const downloadGate = computed<TtsModelDownloadGate>(() => {
  const payload = models.value;
  if (!payload) {
    return { allowed: true, reason: null };
  }
  const gate = resolveModelDownloadGate({
    state: 'missing',
    manifestSource: payload.manifestSource,
    engineCoreVersion: payload.engineCoreVersion
  });
  // 没有可下载行（清单拉取失败 / 引擎未安装 → models 为空）时不展示禁用原因 ——
  // 没有按钮可禁，再报「下载已禁用」是噪音（清单失败已有自己的错误行）。
  // 可下载态只有 missing（只补缺、不覆盖：本地已存在一律 installed，无下载动作）。
  const hasDownloadable = payload.models.some((model) => model.state === 'missing');
  return hasDownloadable ? gate : { allowed: gate.allowed, reason: null };
});

/** restart_required（用户自启引擎）时服务端带回的模型名 = 回滚按钮的目标。 */
const rollbackTargetName = computed(() =>
  lastRestartOutcome.value?.result === 'restart_required' ? lastRestartOutcome.value.model : null
);

const onRollbackModel = () => {
  const name = rollbackTargetName.value;
  if (!name) {
    return;
  }
  void rollbackModel(name);
};

const isModelInstalling = (name: string): boolean => Boolean(install.value?.running) && install.value?.name === name;

const installErrorFor = (name: string): string | null =>
  !install.value?.running && install.value?.name === name ? install.value.error : null;

const installPhaseLabel = computed(() => {
  switch (install.value?.phase) {
    case 'checking':
      return '预检中';
    case 'downloading':
      return '下载中';
    case 'verifying':
      return '校验中';
    case 'installing':
      return '安装中';
    default:
      return '进行中';
  }
});

/** 总字节未知（percent = -1）时用不确定态（来回 30%），不假装知道百分比。 */
const installProgressWidth = computed(() => {
  const percent = install.value?.percent ?? -1;
  return percent >= 0 ? percent : 30;
});

const installProgressText = computed(() => {
  const snapshot = install.value;
  if (!snapshot) {
    return '';
  }
  if (snapshot.percent >= 0 && snapshot.totalBytes > 0) {
    return `${installPhaseLabel.value} ${snapshot.percent}% · ${formatSize(snapshot.receivedBytes)} / ${formatSize(snapshot.totalBytes)}`;
  }
  return snapshot.receivedBytes > 0
    ? `${installPhaseLabel.value} · 已下载 ${formatSize(snapshot.receivedBytes)}`
    : `${installPhaseLabel.value}…`;
});

const formatSize = (bytes: number): string => {
  if (!bytes || bytes <= 0) {
    return '';
  }
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : `${(bytes / 1e6).toFixed(1)}MB`;
};
</script>
