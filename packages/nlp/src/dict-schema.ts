/**
 * 词典字段定位（schema-driven）——ADR-0008 §「字段映射经 metadata().schema 定位，
 * 禁止硬编码」的落地。ADR-0057 起中文两套词典也走同一套定位。
 *
 * ## 为什么必须按 schema 定位
 *
 * 各词典的 `Token.details` 布局不同，硬编码 IPADIC 的字段位在别的词典上会
 * **静默产出错位数据**。本机实测（lindera-nodejs 5.0.1）：
 *
 *   ipadic         base_form=6          reading=7
 *   ipadic-neologd base_form=6          reading=7   （与 ipadic 逐字段相同）
 *   unidic         orthographic_base_form=10  reading=6
 *   sudachidict    normalized_form=8    reading=7   （无 base_form）
 *
 * 实测后果：把 ipadic 的 `{baseForm:6, reading:7}` 用在 unidic 上，`悲しみ` 会得到
 * base=`カナシミ`、read=`悲しみ`——**base 与 reading 整体互换**。
 *
 * 中文两套的字段名不同（cc-cedict 四级词性 / jieba 单级），但都提供
 * `simplified` 与 `pinyin`；用候选名定位即可共用一份映射逻辑。
 *
 * ## schema 从哪里读
 *
 * **不能**从 Node 绑定取：实测 `lindera-nodejs@5.0.1` 的 `Metadata` 对象只有 9 个
 * 标量 getter（`name`/`encoding`/…）与 `toObject()`，两者都不含 schema，`m.schema()`
 * 也不存在。因此 schema 的可靠来源是词典目录内的 `metadata.json`：
 *
 *   <dictPath>/metadata.json → dictionary_schema.fields: string[]
 *
 * ## 索引换算
 *
 * `details` 是 `fields` **去掉前 4 个结构字段**后的投影：
 *
 *   details[i] === fields[i + DETAIL_OFFSET]
 *
 * 依据：官方 wasm 文档把 `Schema.get_custom_fields()` 定义为
 * "Fields beyond index 3"——即 index 0..3 的 `surface` / `left_context_id` /
 * `right_context_id` / `cost` 不进入 details。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

/** details 不含的结构字段数（surface / left_context_id / right_context_id / cost）。 */
export const DETAIL_OFFSET = 4;

/** 词性层级字段名，按语义层级顺序排列。 */
const POS_FIELD_NAMES = [
  'part_of_speech',
  'part_of_speech_subcategory_1',
  'part_of_speech_subcategory_2',
  'part_of_speech_subcategory_3'
] as const;

/**
 * 词典形字段的候选名，按优先级排列。
 *
 * - `base_form`：ipadic / ipadic-neologd
 * - `orthographic_base_form`：unidic（**不要用同表的 `lexeme`**：实测 `バッグ` 的
 *   lexeme 为 `バッグ-bag`，含词源后缀，会污染统计与搜索）
 * - `normalized_form`：sudachidict（无 base_form / orthographic_base_form；
 *   同表的 `dictionary_form_id` 是 ID 而非词形，不可用）
 * - `simplified`：cc-cedict / jieba（繁体输入归一到简体，支持繁→简搜索）
 */
const BASE_FORM_FIELD_CANDIDATES = ['base_form', 'orthographic_base_form', 'normalized_form', 'simplified'] as const;

/**
 * 读音字段的候选名，按优先级排列。
 *
 * - `reading`：全部日语词典 / ko-dic
 * - `pinyin`：cc-cedict / jieba（拼音，不做假名转换）
 */
const READING_FIELD_CANDIDATES = ['reading', 'pinyin'] as const;

/** 词典字段定位结果。索引为 **details 索引**（已减去 DETAIL_OFFSET）。 */
export interface DictFieldMapping {
  /** 词典名（来自 metadata.name），用于日志与调试展示。 */
  dictionaryName: string;
  /** 词性层级字段的 details 索引，按层级顺序；缺失的层级被跳过。 */
  posIndexes: number[];
  /** 词典形字段的 details 索引；该词典没有可用字段时为 undefined。 */
  baseIndex?: number;
  /** 词典形字段名，供调试/日志。 */
  baseFieldName?: string;
  /** 读音字段的 details 索引；该词典没有读音字段时为 undefined。 */
  readingIndex?: number;
}

/** 词典 metadata.json 的最小形状（只声明本模块关心的部分）。 */
interface RawDictionaryMetadata {
  name?: string;
  dictionary_schema?: {
    fields?: unknown;
  };
}

function toDetailIndex(fieldIndex: number): number {
  return fieldIndex - DETAIL_OFFSET;
}

/**
 * 由 `dictionary_schema.fields` 解析出字段定位。
 *
 * 对 ipadic 的结果为 `posIndexes=[0,1,2,3]` / `baseIndex=6` / `readingIndex=7`，
 * 与历史硬编码值**完全一致**——这是本次改造可证零回归的前提。
 */
export function resolveFieldMapping(fields: string[], dictionaryName = 'unknown'): DictFieldMapping {
  const indexOf = (name: string): number | undefined => {
    const index = fields.indexOf(name);
    return index < 0 ? undefined : toDetailIndex(index);
  };

  const posIndexes = POS_FIELD_NAMES.map(indexOf).filter((index): index is number => index !== undefined);

  const baseFieldName = BASE_FORM_FIELD_CANDIDATES.find((name) => fields.includes(name));
  const baseIndex = baseFieldName === undefined ? undefined : indexOf(baseFieldName);
  const readingFieldName = READING_FIELD_CANDIDATES.find((name) => fields.includes(name));

  return {
    dictionaryName,
    posIndexes,
    baseIndex,
    baseFieldName,
    readingIndex: readingFieldName === undefined ? undefined : indexOf(readingFieldName)
  };
}

/**
 * 读取词典目录内的 metadata.json 并解析出字段定位。
 *
 * 失败一律抛错、**不静默回退到硬编码**：错位的字段会污染全库分词结果，
 * 比让该语言降级到兜底 token 更糟（调用方按既有降级路径处理，见 `LinderaAnalyzer`）。
 */
export function loadFieldMapping(dictPath: string): DictFieldMapping {
  const metadataPath = path.join(dictPath, 'metadata.json');

  let raw: string;
  try {
    raw = readFileSync(metadataPath, 'utf8');
  } catch (error) {
    throw new Error(
      `词典元数据缺失：${metadataPath} 读取失败（${error instanceof Error ? error.message : String(error)}）`,
      { cause: error }
    );
  }

  let metadata: RawDictionaryMetadata;
  try {
    metadata = JSON.parse(raw) as RawDictionaryMetadata;
  } catch (error) {
    throw new Error(
      `词典元数据不是合法 JSON：${metadataPath}（${error instanceof Error ? error.message : String(error)}）`,
      { cause: error }
    );
  }

  const fields = metadata.dictionary_schema?.fields;
  if (!Array.isArray(fields) || fields.some((field) => typeof field !== 'string')) {
    throw new Error(`词典元数据缺少 dictionary_schema.fields 字符串数组：${metadataPath}`);
  }
  if (fields.length <= DETAIL_OFFSET) {
    throw new Error(`词典元数据字段数异常（${fields.length} ≤ 结构字段 ${DETAIL_OFFSET}）：${metadataPath}`);
  }

  return resolveFieldMapping(fields as string[], metadata.name ?? path.basename(dictPath));
}
