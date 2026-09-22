import { computed, ref, watch, type Ref } from 'vue';
import type { SongMeta } from './useSongList.js';

/**
 * 曲库目录树（文件夹视图的左栏与右栏派生，design.md §5/§6）。
 *
 * 归属基准是**主进程给的** `rootPath` / `relativeDir` / `dirPath`：本模块不做任何路径
 * 拼接、分隔符判断或大小写折叠 —— 那些规则只有一份实现（`main/services/libraryRoots.ts`），
 * 在这里再写一遍就是第二份真相。
 */

/** 「未归属」顶层节点的身份（不属于任何配置扫描根的条目，prd R9）。 */
export const ORPHAN_NODE_ID = '__orphan__';

/**
 * 未归属节点的显示名。它不是磁盘目录，故不进路由含义的路径集合 ——
 * `id` 用哨兵值而不是空串，避免与"根节点 relativePath 为空"混淆。
 */
const ORPHAN_NODE_NAME = '未归属';

export interface LibraryFolderNode {
  /** 身份 = 绝对目录路径（根节点 = `rootPath`；未归属 = `ORPHAN_NODE_ID`）。 */
  id: string;
  /** 显示名 = 该层目录名（根节点取其目录名；无段则整个字符串）。 */
  name: string;
  /** 面包屑的绝对部分（未归属节点为空串）。 */
  absolutePath: string;
  /** 相对所属根（正斜杠）；根节点与未归属节点为空串。 */
  relativePath: string;
  /** 子树递归歌曲数（= prd R5 的「含子目录 M 首」）。 */
  songCount: number;
  /** 本层直接存放的歌曲数（= prd R5 的「本层 N 首」）。 */
  directCount: number;
  children: LibraryFolderNode[];
}

export interface LibraryFolderRow {
  node: LibraryFolderNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

interface UseLibraryFoldersOptions {
  songs: Ref<SongMeta[]>;
  roots: Ref<string[]>;
  /** 路由 query 里的目标目录 id（绝对路径）；无 / 失效时走回落链。 */
  requestedId: Ref<string | null>;
}

/** 构造期的可变节点：`Map` 累积子节点、歌曲先挂在**叶子**上。 */
interface MutableFolderNode {
  id: string;
  name: string;
  absolutePath: string;
  relativePath: string;
  directSongs: SongMeta[];
  children: Map<string, MutableFolderNode>;
}

/** 去掉尾部（可能的）分隔符后取最后一段；无段时退回整串。 */
function lastPathSegment(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, '');
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return index < 0 ? trimmed : trimmed.slice(index + 1);
}

/**
 * 祖先目录（与 `path.dirname` 同义，但**只做字符串切片**）。
 *
 * 为什么不直接 `song.dirPath` 去掉文件名：目录节点要按层级复用，不能每层都回头问主进程。
 * 切片而不是"根 + 段"拼接，是为了让节点身份仍等于主进程给的 `dirPath` 真值 ——
 * 它同时是路由 query 里的选中键，拼错了就永远选不中。
 */
function ancestorPath(dirPath: string, levelsUp: number): string {
  if (levelsUp <= 0) {
    return dirPath;
  }
  let index = dirPath.length;
  let remaining = levelsUp;
  while (remaining > 0 && index > 0) {
    index -= 1;
    if (dirPath[index] === '\\' || dirPath[index] === '/') {
      remaining -= 1;
    }
  }
  return remaining === 0 ? dirPath.slice(0, index) : dirPath;
}

interface BuiltTree {
  tree: LibraryFolderNode[];
  /** 每个节点的**本层**歌曲（未归属节点 = 全部未归属歌曲，平铺）。 */
  directSongsById: Map<string, SongMeta[]>;
}

/**
 * design.md §5 的七步：分桶 → 建顶层（0 首也建）→ 逐段命中/新建 → 自底向上求
 * `songCount` → 剪掉 0 首的非根节点 → 同级按 `name` 码点序 → 追加平铺的未归属节点。
 *
 * ⚠️ 最易错处：`songCount` **只在自底向上时累加一次**。沿路径一路 `songCount++` 会让
 * 同一个节点被计多次（祖先被它的每一首后代重复加），而 `directCount` 与右栏列表长度
 * 又是另一条口径 —— 三处数字必须自洽（AC3）。
 */
function buildTree(songs: SongMeta[], roots: string[]): BuiltTree {
  const rootNodes: MutableFolderNode[] = [];
  // 渲染层按**逐字字符串**匹配：主进程保证 `rootPath` 与 `roots` 里的条目逐字相同
  // （`libraryRoots` 那侧已完成规整与去重），这里再做一次归一就是第二份规则。
  const rootByPath = new Map<string, MutableFolderNode>();

  for (const root of roots) {
    if (rootByPath.has(root)) {
      continue;
    }
    const node: MutableFolderNode = {
      id: root,
      name: lastPathSegment(root) || root,
      absolutePath: root,
      relativePath: '',
      directSongs: [],
      children: new Map()
    };
    rootByPath.set(root, node);
    rootNodes.push(node);
  }

  const orphanSongs: SongMeta[] = [];

  for (const song of songs) {
    const owner = song.rootPath === null ? undefined : rootByPath.get(song.rootPath);
    // 无归属（改配置后未重建的过渡态）或响应缺 `relativeDir`（旧主进程）→ 未归属桶。
    // 两种情形都不得静默消失。
    if (!owner || typeof song.relativeDir !== 'string') {
      orphanSongs.push(song);
      continue;
    }

    const segments = song.relativeDir.split('/').filter(Boolean);
    let current = owner;
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      let child = current.children.get(segment);
      if (!child) {
        const absolutePath = ancestorPath(song.dirPath, segments.length - 1 - index) || segment;
        child = {
          id: absolutePath,
          name: segment,
          absolutePath,
          relativePath: segments.slice(0, index + 1).join('/'),
          directSongs: [],
          children: new Map()
        };
        current.children.set(segment, child);
      }
      current = child;
    }
    // 只在叶子收集：本层歌曲（根下直存 = 落在根节点自己身上）。
    current.directSongs.push(song);
  }

  const directSongsById = new Map<string, SongMeta[]>();

  const finalize = (node: MutableFolderNode, isRoot: boolean): LibraryFolderNode | null => {
    const children: LibraryFolderNode[] = [];
    for (const child of node.children.values()) {
      const finalized = finalize(child, false);
      if (finalized) {
        children.push(finalized);
      }
    }
    // 同级按 `name` 码点序（与右栏「文件路径」序同族，两处读起来是一套序）。
    children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const directCount = node.directSongs.length;
    const songCount = directCount + children.reduce((sum, child) => sum + child.songCount, 0);
    // 剪枝：子树里一首歌都没有的**非根**节点不出现（"磁盘上有目录但没歌"）。
    // 根节点无论几首都保留 —— 顶层 = 配置的全部音频文件夹（AC2）。
    if (!isRoot && songCount === 0) {
      return null;
    }

    directSongsById.set(node.id, node.directSongs);
    return {
      id: node.id,
      name: node.name,
      absolutePath: node.absolutePath,
      relativePath: node.relativePath,
      songCount,
      directCount,
      children
    };
  };

  const tree: LibraryFolderNode[] = [];
  for (const rootNode of rootNodes) {
    const finalized = finalize(rootNode, true);
    if (finalized) {
      tree.push(finalized);
    }
  }

  // 未归属：单列一个顶层节点、其下**平铺**（不再按绝对目录分层，R9）。
  // 只在真的有此类条目时出现。
  if (orphanSongs.length > 0) {
    directSongsById.set(ORPHAN_NODE_ID, orphanSongs);
    tree.push({
      id: ORPHAN_NODE_ID,
      name: ORPHAN_NODE_NAME,
      absolutePath: '',
      relativePath: '',
      songCount: orphanSongs.length,
      directCount: orphanSongs.length,
      children: []
    });
  }

  return { tree, directSongsById };
}

function firstNodeWithSongs(nodes: LibraryFolderNode[]): LibraryFolderNode | null {
  for (const node of nodes) {
    if (node.songCount > 0) {
      return node;
    }
    const nested = firstNodeWithSongs(node.children);
    if (nested) {
      return nested;
    }
  }
  return null;
}

export function useLibraryFolders(options: UseLibraryFoldersOptions) {
  const built = computed(() => buildTree(options.songs.value, options.roots.value));
  const tree = computed(() => built.value.tree);
  const directSongsById = computed(() => built.value.directSongsById);

  const nodeIndex = computed(() => {
    const index = new Map<string, LibraryFolderNode>();
    const walk = (nodes: LibraryFolderNode[]) => {
      for (const node of nodes) {
        index.set(node.id, node);
        walk(node.children);
      }
    };
    walk(tree.value);
    return index;
  });

  const directoryCount = computed(() => nodeIndex.value.size);

  // ── 展开态：只留内存、不持久化（R8 / AC8）──────────────────────────────────
  // 初值 = 全部根节点 id + 未归属 id：进页面即"只展开根"。
  const topLevelIds = computed(() => tree.value.map((node) => node.id));
  const expandedIds = ref<Set<string>>(new Set(topLevelIds.value));
  let knownTopLevelIds = new Set(topLevelIds.value);

  // 曲库刷新 / 根配置变化后重播种：保留**仍存在**的展开项（含已展开的子目录），
  // 补上新出现的顶层节点（新配置的根、新出现的未归属节点）。
  watch(topLevelIds, (ids) => {
    const valid = nodeIndex.value;
    const next = new Set<string>();
    for (const id of expandedIds.value) {
      if (valid.has(id)) {
        next.add(id);
      }
    }
    for (const id of ids) {
      if (!knownTopLevelIds.has(id)) {
        next.add(id);
      }
    }
    expandedIds.value = next;
    knownTopLevelIds = new Set(ids);
  });

  const toggleExpand = (id: string) => {
    const next = new Set(expandedIds.value);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    expandedIds.value = next;
  };

  /**
   * 展开每一层（左栏「全部展开」）。
   *
   * 只收集**有子节点**的节点 —— 与 `rows` 的 `hasChildren` 判据同源。叶子进不进集合都不影响
   * 渲染，但少一半无意义的状态。
   */
  const expandAll = () => {
    const next = new Set<string>();
    for (const [id, node] of nodeIndex.value) {
      if (node.children.length > 0) {
        next.add(id);
      }
    }
    expandedIds.value = next;
  };

  /**
   * 合上每一层（左栏「全部合上」）：**连根一起折叠**，只剩顶层可见。
   *
   * ⚠️ 与 `resetExpansion()` **不是**一回事：那个是"只展开根"（进入本视图时的默认形态）。
   * 只有 `expandAll` ↔ `collapseAll` 互为严格相反操作；`resetExpansion` 是回到初始视角。
   * 两者都只动展开态，不碰选中目录（选中归路由 query）。
   */
  const collapseAll = () => {
    expandedIds.value = new Set();
  };

  /**
   * 复位到"只展开根"。由组合根在**进入本视图**时触发（`useViewEntryEffects`）：
   * 展开态刻意不持久化，而本 composable 归组合根持有，不复位就会跨页面留存。
   */
  const resetExpansion = () => {
    expandedIds.value = new Set(topLevelIds.value);
    knownTopLevelIds = new Set(topLevelIds.value);
  };

  /** 左栏渲染用的展平列表（不用递归组件，也便于键盘导航）。 */
  const rows = computed<LibraryFolderRow[]>(() => {
    const result: LibraryFolderRow[] = [];
    const walk = (nodes: LibraryFolderNode[], depth: number) => {
      for (const node of nodes) {
        const hasChildren = node.children.length > 0;
        const isExpanded = hasChildren && expandedIds.value.has(node.id);
        result.push({ node, depth, hasChildren, isExpanded });
        if (isExpanded) {
          walk(node.children, depth + 1);
        }
      }
    };
    walk(tree.value, 0);
    return result;
  });

  // ── 选中与回落（design.md §6）──────────────────────────────────────────────
  // query 命中 → 用它；否则第一个有歌的节点；都没有（库空）→ null（右栏走组件默认空态）。
  // 回落结果**不写回 URL**：URL 表达的是"用户请求看的目录"，写回会引入导航回环。
  const selectedNode = computed<LibraryFolderNode | null>(() => {
    const requested = options.requestedId.value;
    if (requested) {
      const matched = nodeIndex.value.get(requested);
      if (matched) {
        return matched;
      }
    }
    return firstNodeWithSongs(tree.value);
  });

  /** 选中目录**及其全部子目录**的歌曲（递归口径，与 `songCount` 同源）。 */
  const selectedSongs = computed<SongMeta[]>(() => {
    const root = selectedNode.value;
    if (!root) {
      return [];
    }
    const result: SongMeta[] = [];
    const visit = (node: LibraryFolderNode) => {
      result.push(...(directSongsById.value.get(node.id) ?? []));
      for (const child of node.children) {
        visit(child);
      }
    };
    visit(root);
    return result;
  });

  const selectedTotalSize = computed(() =>
    selectedSongs.value.reduce((total, song) => total + (Number.isFinite(song.fileSize) ? song.fileSize : 0), 0)
  );

  /** 库空 → undefined（用组件自带文案）；库非空但该目录 0 首 → 区别于"库空"的文案。 */
  const emptyHint = computed<string | undefined>(() => {
    if (options.songs.value.length === 0) {
      return undefined;
    }
    return '此目录下暂无已入库歌曲';
  });

  return {
    tree,
    rows,
    nodeIndex,
    directoryCount,
    selectedNode,
    selectedSongs,
    selectedTotalSize,
    emptyHint,
    toggleExpand,
    expandAll,
    collapseAll,
    resetExpansion
  };
}
