/**
 * 引擎绑定版本（ADR-0020）。
 *
 * 分词词典的二进制格式与 `lindera` 绑定版本绑定（官方有 `migration_v5_to_v6`
 * 破坏性变更文档：v5.3.0 起词典格式为 v2，`dict.da` 拆为 `dict.trie` + `dict.valsidx`），
 * 因此**下载哪个版本的词典必须由这个值推导**，不能写死、不能让用户选。
 * 取"最新"会拿到引擎读不了的词典。
 *
 * 单独成文件是为了让 `dict-catalog.ts` 保持纯数据与纯逻辑——它不该因为引用了
 * 一个版本号就顺带加载原生绑定。
 */

import { version as bindingVersion } from 'lindera';

/**
 * 当前生效的 `lindera` 版本，如 `'6.2.0'`。
 * 失败时抛错而不是回落一个猜测值：词典版本猜错会静默产出读不了的词典。
 */
export function getEngineBindingVersion(): string {
  const value = typeof bindingVersion === 'function' ? bindingVersion() : '';
  if (!value) {
    throw new Error('无法读取 lindera 绑定版本；词典版本必须与绑定版本对齐。');
  }
  return value;
}
