/**
 * 设置页「分词词典」的可选用判定（纯函数，ADR-0020 / ADR-0057）。
 *
 * 设置页渲染全部 7 套：日语 4 套与中文 2 套可选用，韩语只有一套、安装即生效。
 * 这里只保留与按钮可见性有关的纯函数。
 */

import type { TokenizerDictionaryItem } from '@shared/types/tokenizerDictionary.js';

/** 随应用只读提供的内置词典，不进入下载 / 删除生命周期。 */
export function isBundledTokenizerDictionary(item: TokenizerDictionaryItem): boolean {
  return item.bundled === true;
}

/**
 * 该词典是否该显示「选用」按钮。
 *
 * 三重条件缺一不可：可配置（日语四套 + 中文两套）、已安装（未下载完就切过去跑不起来）、
 * 尚未被选中（已选中的项再点一次只会写同一个期望值）。
 */
export function canSelectTokenizerDictionary(item: TokenizerDictionaryItem): boolean {
  return item.configurable && item.installed && !item.deleted && !item.selected;
}

/**
 * 是否显示「删除」。
 *
 * 只要本地目录可用或 pin 精确已安装就允许删除；下载中不允许（安装器正在写目录）。
 * 随应用只读提供的内置词典通过停用标记删除；可写词典仍删除工作区目录。
 */
export function canRemoveTokenizerDictionary(item: TokenizerDictionaryItem): boolean {
  if (isBundledTokenizerDictionary(item) && (item.effective || item.selected)) {
    return false;
  }
  return (item.usable || item.installed) && !item.deleted && !item.downloading;
}

/** 已删除的随包词典可从同一只读安装资源恢复。 */
export function canRestoreTokenizerDictionary(item: TokenizerDictionaryItem): boolean {
  return isBundledTokenizerDictionary(item) && item.deleted === true;
}
