/**
 * 设置页「分词词典」的可选用判定（纯函数，ADR-0020 / ADR-0054）。
 *
 * 官方设置页只渲染 API `scope=official` 返回的四套日语词典；这里只保留
 * 与按钮可见性有关的纯函数，不再按语言分组。
 */

import type { TokenizerDictionaryItem } from '@shared/types/tokenizerDictionary.js';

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
