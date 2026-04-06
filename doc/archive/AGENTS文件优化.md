## 🔧 核心优化方案：文档解耦与多层级引导

要把一个臃肿的 `AGENTS.md` 拆解开，你可以参考以下这套“分而治之”的策略：

### 1. 建立 `.github/copilot-instructions.md` (或类似配置)

**👉 策略：** 将**代码风格规范**（Style Guide）和**技术栈约定**（Best Practices）这种长期不变的东西抽离出来。

- **作用：** 现代 AI 工具（如 Cursor, Copilot）会自动索引项目根目录下的特定配置文件。
- **内容：** 比如“变量命名用 camelCase”、“React 组件必须用函数式”等。

### 2. 采用 `docs/adr/` (架构决策记录)

**👉 策略：** 所有的**功能变更逻辑**和**架构演进**不要写在日志里，而是写成独立的 ADR 文件。

- **内容：** 每一个重大变更就是一个 `.md` 文件。
- **优势：** AI 只需要在涉及相关功能时去读取特定的 ADR，而不是每次都吞下整个变更史喵~ (o´ω`o)ﾉ

### 3. 使用 `CHANGELOG.md` 规范化日志

**👉 策略：** 让 `AGENTS.md` 只保留**最近 3 个版本**的日志概要，旧的全部归档到标准的 `CHANGELOG.md`。

- **提示：** 除非是在做历史追溯，否则 AI 并不需要知道你半年前修了什么 Bug 喵。

------

## 🔥 进阶大招：建立索引式 `AGENTS.md`

不要在 `AGENTS.md` 里写具体内容，而是把它作为**目录（Entry Point）**。

Markdown

```
# Agent Instructions
Current Project Context: Developing Electron Lyric Player

## 📂 Project Structure & Guidelines
- Core Rules: [Link to .github/rules.md]
- Database Schema: [Link to docs/db_schema.md]

## 🛠 Active Task (Focus here!)
- Current Focus: Implementing Japanese morphological analysis.
- Recent Change: Optimized SQLite query performance.

## 📝 Recent Logs
- [v1.2.0] Added Kuromoji.js support.
- (Older logs archived in CHANGELOG.md)
```

------

## ✅ 总结与建议

- **分离变与不变：** 规范（不变）放配置，功能（变）放 ADR，历史（旧）放 Log。
- **按需喂食：** 不要指望 AI 一次性消化几千行的 Markdown，它会噎住的のさ！
- **利用上下文索引：** 在 `AGENTS.md` 中使用相对路径指向其他文件，AI 能够根据你的需求自动跳转读取。
