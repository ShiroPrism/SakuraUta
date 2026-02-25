# 🎧 项目名称

**okashi「お歌詞」**

> 让单词在音乐中被再次听见。

------

# 🧠 总体技术策略（核心原则）

在任何 UI 出现之前：

```
核心逻辑必须是 Node 可独立运行
```

也就是说：

```
packages/
  core/
  jp-nlp/
  lyric-parser/
  indexer/
  search/
```

这些全部必须：

- 不依赖 Electron
- 不依赖 UI
- 可 CLI 运行
- 可单元测试

Electron 只是壳。

这个决定会让你未来永远不后悔なのだ ✨

------

# 🧱 阶段划分总览

| 阶段 | 名称          | 目标              |
| ---- | ------------- | ----------------- |
| P0   | 架构准备      | 项目骨架搭建      |
| P1   | CLI 原型      | 跑通“搜索→时间戳” |
| P2   | 索引系统稳定  | 可重建、可维护    |
| P3   | Electron 套壳 | 最小桌面应用      |
| P4   | 搜索体验优化  | 学习工具化        |
| P5   | 发布准备      | 开源级工程化      |

------

# 🧱 P0 — 架构准备阶段

## 🎯 目标

构建 monorepo + 模块分层。

## 📦 任务

### 1️⃣ 初始化项目

建议：

```
pnpm workspace
```

目录结构：

```
apps/
  desktop/
packages/
  core/
  jp-nlp/
  lyric-parser/
  indexer/
  search/
data/
scripts/
```

------

### 2️⃣ 定义统一数据模型（最重要）

```
interface LyricLine {
  songId: string
  time: number
  rawText: string
}

interface TokenIndex {
  songId: string
  time: number
  surface: string
  base: string
  pos: string
}
```

这个模型以后不能乱改。

------

# 🧪 P1 — CLI 可运行原型

> 🔥 这是整个项目真正的 MVP

没有 UI。

## 🎯 目标

实现：

```
node cli search 食べる
→ 输出：
songA @ 83.45
```

------

## 📌 子步骤

### 1️⃣ 文件扫描模块

- 递归扫描目录
- 匹配音频 + LRC
- 生成 songId

------

### 2️⃣ LRC 解析模块

输入：

```
[01:23.45] 君は何を食べていたの？
```

输出：

```
{
  time: 83.45,
  rawText: "君は何を食べていたの？"
}
```

------

### 3️⃣ 日语形态分析封装

使用：

- MeCab

封装统一接口：

```
analyze(text): Token[]
```

------

### 4️⃣ SQLite FTS 建立索引

表结构：

```
CREATE VIRTUAL TABLE lyric_index USING fts5(
  base,
  surface,
  song_id,
  time UNINDEXED,
  raw_text UNINDEXED
);
```

------

### 5️⃣ CLI 搜索流程打通

流程：

```
输入
→ MeCab 取原形
→ FTS MATCH
→ 输出
```

------

🎯 到这里为止，你已经完成：

> 语言语料搜索引擎

UI 只是皮肤。

------

# 🧱 P2 — 索引系统工程化

## 🎯 目标

让索引变成“可维护系统”

------

## 增强点

### ✅ 增量索引

- 检测文件修改时间
- 只更新变更文件

------

### ✅ 重建索引命令

```
node cli rebuild
```

------

### ✅ 错误处理

- MeCab 崩溃
- LRC 格式异常
- 文件编码异常

------

### ✅ 性能优化

- 批量事务写入
- FTS 优化参数

------

这一步完成后，你已经拥有：

> 一个严肃可用的后端系统

なのだ (๑•̀ㅂ•́)و✧

------

# 🖥 P3 — Electron 最小桌面壳

现在才轮到 Electron。

------

## 🎯 目标

实现：

- 搜索框
- 命中列表
- 点击播放跳转

------

## 📦 技术结构

```
Electron Main (Node)
  ↕ IPC
Renderer (Vue 3)
```

------

### Main 负责：

- 调用 core
- 调用 search
- 调用 SQLite

------

### Renderer 负责：

- UI
- 列表展示
- 高亮命中词

------

## 播放实现

```
audio.currentTime = hit.time
audio.play()
```

简单暴力。

------

# 🚀 P4 — 学习体验增强

这是项目开始“有灵魂”的阶段。

------

## 功能增强列表

### ✨ 1️⃣ 命中词高亮

根据 surface 字段定位高亮。

------

### ✨ 2️⃣ 同一首歌聚合展示

不要把同一首歌拆成 10 行。

------

### ✨ 3️⃣ 历史搜索记录

变成学习轨迹。

------

### ✨ 4️⃣ 读音显示

MeCab 第 8 列读取。

------

### ✨ 5️⃣ 快捷键跳转

例如：

```
Enter → 播放
↑ ↓ → 切换命中
```

------

# 📦 P5 — 开源级工程完善

## 🎯 目标

让别人愿意用。

------

### 📄 必做

- README 动机说明
- Demo GIF
- 架构图
- Roadmap

------

### 📦 打包发布

使用：

```
electron-builder
```

生成：

- Windows 安装包
- portable 版本

------

### 🧪 单元测试

核心模块必须可测试：

- lyric-parser
- jp-nlp 封装
- search

------

