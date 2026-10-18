/**
 * 导入弹窗的**逐曲行投影**（唯一一份列表的形状来源）。
 *
 * 为什么要独立成模块：导入 UI 此前有三份近似实现（预览列表 / 在线结果列表 / 落盘结果列表），
 * 导入过程中同一份歌单会上下出现两次。合并成一份后，行必须能把**三种数据源**
 * （预览曲目 / 在线结果 / 落盘结果）投影成同一个形状 —— 那段逻辑是纯数据变换，
 * 独立出来才能被直接测（`apps/desktop/tests/import-unified-list.test.mjs`），
 * 而不是靠正则从 `.vue` 里刮出来跑。
 */

import { PLATFORM_LABELS } from './useImport.js';
import type {
  ImportPlatformId,
  ImportTrack,
  ImportTrackResult,
  OnlineTrackResult,
  SourceFailureReason
} from './useImport.js';

/** 行的语义色调。`fail` 是唯一使用 `--ok-danger` 的档（真的播不了/ 写盘失败）。 */
export type RowTone = 'brand' | 'ok' | 'muted' | 'fail';

export interface RowStatus {
  label: string;
  tone: RowTone;
  /** 第二行的补充信息：换源来源 / 取源通道 / 失败原因。 */
  detail: string;
}

export interface ImportRow {
  key: string;
  index: number;
  title: string;
  /** 第二行 = 艺人 + （有detail 时）` · ` + detail。 */
  artistsLabel: string;
  status: RowStatus;
}

/** 取源失败三类的展示口径（ADR-0043 决策 5）：顺序 = 补救手段从「换通道」到「需登录态」。 */
export const SOURCE_FAILURE_ROWS: Array<{ key: SourceFailureReason; label: string; hint: string }> = [
  { key: 'platform_marked', label: '平台标记不可取源', hint: '平台只给试听片段，可换解析通道' },
  { key: 'no_match', label: '换源未命中', hint: '换平台没找到同一首' },
  { key: 'no_url', label: '命中但无直链', hint: '找到了但拿不到直链（多需登录态）' }
];

/** 取源失败原因的用户可读标签。三类分开显示，因为补救手段完全不同。 */
export function sourceFailureLabel(reason: SourceFailureReason): string {
  return SOURCE_FAILURE_ROWS.find((row) => row.key === reason)?.label ?? '取源失败';
}

/**
 * 预览期的行状态。
 *
 * ⚠️ `playable === false` 在 ADR-0043 之后**不等于**「取不到源」—— 平台标 VIP 只说明
 * 原平台只给试听片段（实测恒定 30秒/481,115 字节），gdstudio 通道能拿到完整音源（实测 40/40）。
 * 故文案是「平台标 VIP」而非旧版的「不可取源」，避免误导。
 */
function previewStatus(track: ImportTrack): RowStatus {
  if (track.playable) {
    return { label: '待导入', tone: 'muted', detail: '' };
  }
  return {
    label: track.unplayableReason === 'vip' ? '平台标 VIP' : '平台标记受限',
    tone: 'muted',
    detail: ''
  };
}

function onlineStatus(result: OnlineTrackResult): RowStatus {
  const notes: string[] = [];
  if (result.source) {
    if (result.source.channel === 'gdstudio') {
      notes.push('GD音乐台');
    } else if (result.source.resolvedFrom !== result.track.platform) {
      notes.push(`换源自${PLATFORM_LABELS[result.source.resolvedFrom]}`);
    }
  } else if (result.sourceFailure) {
    notes.push(`取源失败：${sourceFailureLabel(result.sourceFailure.reason)}`);
  }
  if (result.reason) {
    notes.push(result.reason);
  }
  const detail = notes.join(' · ');

  // 取源失败是最硬的信号（该曲真的播不了），优先于歌词状态。
  if (!result.source) {
    return { label: result.sourceFailure ? '取源失败' : '不可在线播放', tone: 'fail', detail };
  }
  if (result.lyricState === 'ok') {
    return { label: '歌词已收', tone: 'brand', detail };
  }
  return { label: result.lyricState === 'untimed' ? '无时间轴' : '无歌词', tone: 'muted', detail };
}

function landingStatus(result: ImportTrackResult): RowStatus {
  const notes: string[] = [];
  if (result.resolvedFrom) {
    notes.push(`换源自${PLATFORM_LABELS[result.resolvedFrom]}`);
  }
  if (result.reason) {
    notes.push(result.reason);
  }
  const detail = notes.join(' · ');

  if (result.outcome === 'imported') {
    return { label: '已导入', tone: 'ok', detail };
  }
  if (result.outcome === 'skipped') {
    return { label: '已跳过', tone: 'muted', detail };
  }
  return { label: '失败', tone: 'fail', detail };
}

/**
 * 结果表的一项：**自带投影函数**，避免下游靠字段存在性去猜结果类型。
 *
 * 刻意用 `{kind, result}` 的可辨联合而非 `(result: never) => RowStatus`：
 * 后者会把 `Map` 的键类型推断成 `string | string[]`（元组与键混淆），并连带把
 * `artists` 推成 `string | string[]`。这里在构造处就把窄类型固定住。
 */
type ResultEntry = { kind: 'online'; result: OnlineTrackResult } | { kind: 'landing'; result: ImportTrackResult };

function projectEntry(entry: ResultEntry): RowStatus {
  return entry.kind === 'online' ? onlineStatus(entry.result) : landingStatus(entry.result);
}

function trackOf(entry: ResultEntry): ImportTrack {
  return entry.result.track;
}

export interface BuildRowsInput {
  previewTracks: ImportTrack[];
  onlineResults: OnlineTrackResult[];
  landingResults: ImportTrackResult[];
}

/**
 * 列表的**脊梁**是预览曲目（顺序稳定），结果按 `平台:id` 就地覆盖。
 *
 * 用预览当脊梁而非「结果按完成序追加」是刻意的：后者每来一条就把行往下插，
 * 用户正在看的那一行会被顶走；按脊梁定位则行位置恒定，只有状态在改。
 *
 * 三条边界：
 * - 预览缺失（离开页面后回来 / 重启）⇒ 以结果为脊梁，列表不空；
 * - 结果里有、预览里没有的曲目（歌单在预览与导入之间变动过）⇒ 追加在末尾，不丢结果；
 * - 预览与结果同批 ⇒ 行数恒等于预览曲数，**绝不翻倍**（这正是本次要修的缺陷）。
 */
export function buildImportRows(input: BuildRowsInput): ImportRow[] {
  // ⚠️ `new Map(...)` 的实参必须**显式标注为 `[string, ResultEntry]` 元组**：
  // 否则 TS 把 `.map()` 的返回推断成 `(string | ResultEntry)[]`，键类型退化成
  // `string | string[]`，下游 `artistsLabel` 拼接与 `trackOf` 取值全部报错。
  const onlineByKey = new Map<string, ResultEntry>(
    input.onlineResults.map((result): [string, ResultEntry] => [
      `${result.track.platform}:${result.track.id}`,
      { kind: 'online', result }
    ])
  );
  const landingByKey = new Map<string, ResultEntry>(
    input.landingResults.map((result): [string, ResultEntry] => [
      `${result.track.platform}:${result.track.id}`,
      { kind: 'landing', result }
    ])
  );
  const find = (key: string): ResultEntry | undefined => onlineByKey.get(key) ?? landingByKey.get(key);

  const toRow = (key: string, index: number, title: string, artists: string, status: RowStatus): ImportRow => ({
    key,
    index,
    title,
    artistsLabel: status.detail ? `${artists} · ${status.detail}` : artists,
    status
  });

  const rowOf = (key: string, index: number, track: ImportTrack, status: RowStatus): ImportRow =>
    toRow(key, index, track.title, track.artists.join('、') || '未知艺人', status);

  const spine = input.previewTracks;
  const mapped = spine.map((track, index) => {
    const key = `${track.platform}:${track.id}`;
    const hit = find(key);
    return rowOf(key, index, track, hit ? projectEntry(hit) : previewStatus(track));
  });

  // 预览缺失（离开页面后回来 / 重启）时以结果为脊梁，保证列表不空。
  if (spine.length === 0) {
    return [...onlineByKey, ...landingByKey].map(([key, hit], index) =>
      rowOf(key, index, trackOf(hit), projectEntry(hit))
    );
  }

  // 预览里没有、但结果里有的行（歌单在预览与导入之间变动过）—— 追加在末尾，不丢结果。
  const known = new Set(mapped.map((row) => row.key));
  const extras: ImportRow[] = [];
  for (const [key, hit] of [...onlineByKey, ...landingByKey]) {
    if (known.has(key)) continue;
    known.add(key);
    extras.push(rowOf(key, mapped.length + extras.length, trackOf(hit), projectEntry(hit)));
  }
  return [...mapped, ...extras];
}

/** 平台展示名（供视图模板复用，避免各处自建映射）。 */
export function platformLabelOf(platform: ImportPlatformId): string {
  return PLATFORM_LABELS[platform];
}
