/**
 * 词典下载完成后的收敛判定（ADR-0020 / ADR-0057）。
 *
 * 下载完成时**无条件**要做的是重载查询侧分析器（缺失词典在 `LinderaAnalyzer.getLang`
 * 里被缓存成 `null`，不重载就永远看不到新词典）；本模块只回答**另一件事**：要不要再排
 * 一次后台收敛（reproject → enrich）去补齐此前因缺词典被跳过的行。
 *
 * 拆成不依赖 Electron / 服务单例的纯函数，是因为这里有两条最容易搞错的约束，
 * 需要钉在单测里（`apps/desktop/tests/dictionary-converge-policy.test.mjs`）：
 *   1. 存在待重建的日语 / 中文切换时**不排** —— enrich 用期望词典、查询侧用生效词典，
 *      此时补 enrich 会把两套口径混进同一个库（交给重建链收尾）；
 *   2. 下载了**未生效**的日语 / 中文词典时**不排** —— 索引口径没变，用户还需要「选用 + 重建」。
 */
import { findTokenizerDictionary } from '@okashi/jp-nlp';

export interface DictionaryConvergeInput {
  /** 刚安装完成的词典 id（必来自 catalog，`startDictionaryDownload` 已校验）。 */
  installedId: string;
  /** 日语选择是否存在待重建切换（`ja.desired !== ja.effective`）。 */
  jaRebuildRequired: boolean;
  /** 中文选择是否存在待重建切换（`zh.desired !== zh.effective`）。 */
  zhRebuildRequired: boolean;
  /** 查询侧当前生效的日语词典 id（`searchRuntime.getJaDictKind()`）。 */
  currentJaDictKind: string;
  /** 查询侧当前生效的中文词典 id（`searchRuntime.getZhDictKind()`）。 */
  currentZhDictKind: string;
}

/**
 * 是否需要在重载之后排一次后台收敛。
 *
 * 成立条件等价于「索引口径没有待切换的变化，且这次下载让当前口径变得可富化」：
 * - 当前生效的 ja / zh 词典重下（例如先缺失、后补齐）→ 对应语言的行才终于可富化；
 * - ko-dic 安装即生效 → 可以直接补韩语 token；
 * - 下载了未选中的 ja / zh 词典 → 只重载，不碰索引口径。
 */
export function shouldConvergeAfterDictionaryInstall(input: DictionaryConvergeInput): boolean {
  if (input.jaRebuildRequired || input.zhRebuildRequired) {
    return false;
  }
  const spec = findTokenizerDictionary(input.installedId);
  if (!spec) {
    return false;
  }
  if (spec.language === 'ja') {
    return input.installedId === input.currentJaDictKind;
  }
  if (spec.language === 'zh') {
    return input.installedId === input.currentZhDictKind;
  }
  return true;
}
