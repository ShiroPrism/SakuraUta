/**
 * 设置页「分词词典」的分组与可选用判定（纯函数，ADR-0020）。
 *
 * 抽成无宿主依赖的模块，是为了让「日语四套 / 其他语言两项」的分组与
 * 「ko / zh 永不出现选用」这条口径能在纯单测里钉住（`TokenizerDictionaryPanel.vue`
 * 是唯一消费者，SFC 本身不进单测）。
 */

import type { TokenizerDictionaryItem } from '@shared/types/tokenizerDictionary.js';

export interface TokenizerDictionaryGroups {
  /** 日语可配置项（可下载 + 可选用 + 参与 desired/effective）。 */
  ja: TokenizerDictionaryItem[];
  /** 其他语言（ko / zh）：只下载，不参与选择口径。 */
  other: TokenizerDictionaryItem[];
}

/**
 * 按语言把状态项分成两组，**保持输入顺序**（服务端顺序即展示顺序：
 * 可配置的日语项在前，`ipadic` 为默认首项）。
 */
export function groupTokenizerDictionaries(items: TokenizerDictionaryItem[]): TokenizerDictionaryGroups {
  const ja: TokenizerDictionaryItem[] = [];
  const other: TokenizerDictionaryItem[] = [];
  for (const item of items) {
    if (item.language === 'ja') {
      ja.push(item);
    } else {
      other.push(item);
    }
  }
  return { ja, other };
}

/**
 * 该词典是否该显示「选用」按钮。
 *
 * 三重条件缺一不可：可配置（仅日语四套）、已安装（未下载完就切过去跑不起来）、
 * 尚未被选中（已选中的项再点一次只会写同一个期望值）。
 */
export function canSelectTokenizerDictionary(item: TokenizerDictionaryItem): boolean {
  return item.configurable && item.installed && !item.selected;
}

/**
 * 是否显示「删除」。
 *
 * 只要本地目录可用或 pin 精确已安装就允许删除；下载中不允许（安装器正在写目录）。
 * 「生效中的日语词典」也可以删——确认弹窗会额外警告，删除后重新下载即可恢复。
 */
export function canRemoveTokenizerDictionary(item: TokenizerDictionaryItem): boolean {
  return (item.usable || item.installed) && !item.downloading;
}
