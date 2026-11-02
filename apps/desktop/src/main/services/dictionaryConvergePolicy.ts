/**
 * 词典下载完成后的收敛判定（11-02「分词词典按需下载」Stage 4 / ADR-0020）。
 *
 * 下载完成时**无条件**要做的是重载查询侧分析器（缺失词典在 `LinderaAnalyzer.getLang`
 * 里被缓存成 `null`，不重载就永远看不到新词典）；本模块只回答**另一件事**：要不要再排
 * 一次后台收敛（reproject → enrich）去补齐此前因缺词典被跳过的行。
 *
 * 拆成不依赖 Electron / 服务单例的纯函数，是因为这里有两条最容易搞错的约束，
 * 需要钉在单测里（`apps/desktop/tests/dictionary-converge-policy.test.mjs`）：
 *   1. 存在待重建的日语切换时**不排** —— enrich 用 desired 词典、查询侧用 effective，
 *      此时补 enrich 会把两套口径混进同一个库（交给重建链收尾）；
 *   2. 下载了**未生效**的日语词典时**不排** —— 索引口径没变，用户还需要「选用 + 重建」。
 */
import { isConfigurableTokenizerDictionary } from '@okashi/jp-nlp';

export interface DictionaryConvergeInput {
  /** 刚安装完成的词典 id（必来自 catalog，`startDictionaryDownload` 已校验）。 */
  installedId: string;
  /** `getDictionaryStatus().rebuildRequired`：`desired !== effective`（只描述日语选择）。 */
  rebuildRequired: boolean;
  /** 查询侧当前生效的日语词典 id（`searchRuntime.getJaDictKind()`）。 */
  currentJaDictKind: string;
}

/**
 * 是否需要在重载之后排一次后台收敛。
 *
 * 成立条件等价于「索引口径没有待切换的变化，且这次下载让当前口径变得可富化」：
 * - ko / zh（非日语可配置项）下载 → 可以让此前被跳过的韩/中行拿真 token；
 * - 当前生效的日语词典重下（例如先缺失、后补齐）→ 日文行才终于可富化；
 * - 其余日语词典下载（未选用 / 待重建）→ 只重载，不碰索引口径。
 */
export function shouldConvergeAfterDictionaryInstall(input: DictionaryConvergeInput): boolean {
  if (input.rebuildRequired) {
    return false;
  }
  const installedIsJa = isConfigurableTokenizerDictionary(input.installedId);
  if (installedIsJa && input.installedId !== input.currentJaDictKind) {
    return false;
  }
  return true;
}
