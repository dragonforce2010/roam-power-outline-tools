# Roam Power Outline Tools 大纲工具

**列表乱了？按字母、日期或待办状态排好。把一段话拆成块、合并块、去掉重复。改主意了？撤销。**

![Roam Power Outline Tools](https://raw.githubusercontent.com/dragonforce2010/roam-power-outline-tools/main/docs/media/market.gif)

- 🔤 **排得像人排的。** Book 2 在 Book 10 前面。
- ✂️ **把一段话拆成块，** 不会切断链接和代码。
- 🧩 **引用不会断。** 别处用到的块，合并时不会被删。

[English](https://github.com/dragonforce2010/roam-power-outline-tools/blob/main/README.md)

## 细节

- **懂 Roam 的排序。** 自然数排序（Book 2 在 Book 10 前）、中文按拼音、忽略 TODO/DONE 和 `**标记**`，也可按日期引用、任务状态、创建或编辑时间——一次原子 `reorderBlocks` 完成。
- **尊重标记的拆分。** 按行、按句（识别 `e.g.`、`3.5`、`example.com`）、按逗号或任意文本——绝不在 `[[链接]]`、`((引用))`、`{{组件}}`、代码（行内或多行代码块）或公式内部断开。原块保留 uid。
- **绝不破坏引用的合并。** 被别处引用的块会保留为子块而不是删除。
- **安全撤销。** 撤销是反向操作，不会重建你的块，uid 和引用继续有效；如果这些块之后有改动，会拒绝撤销并保持原样。

## 安装

1. 在 Roam 左侧栏打开 **Roam Depot**。
2. 搜索 **Roam Power Outline Tools**，点击 **Install**。
3. 设置位于 **Settings → Roam Power Outline Tools**。

## 使用

1. 右键圆点 → Extensions → **Outline Tools: Sort children…**（或直接 A → Z）、**Split block…**、**Remove duplicate children**、**Flatten children**。
2. 多选块 → 多选菜单 → **Merge selected blocks** 或 **Copy block refs (parents only)**。
3. 在块里输入 `/Sort children`。

![Roam Power Outline Tools](https://raw.githubusercontent.com/dragonforce2010/roam-power-outline-tools/main/docs/media/hero.png)

## 命令

- Outline Tools: Sort children of focused block…
- Split focused block…
- Merge selected blocks
- Copy block refs of selection (parents only)
- Undo last operation

## 设置

- 按可见文本排序（忽略标记）
- 拆分片段作为兄弟块 / 子块
- 合并时用空格 / 换行连接
- 界面语言

## 隐私与数据

只在你执行操作时写入；不联网。

## 已知限制

- 中文排序规则会把汉字（按拼音）排在拉丁字母之前。
- 撤销保留最近 20 次操作，Roam 刷新后清空；因为块有改动而拒绝撤销时也会清空。
- 撤销合并或去重会重新创建被删除的块：uid、文字和格式不变，但创建时间是新的；其他扩展存在块上的属性（`:block/props`）不会恢复。

## 质量

使用 Roam 自带的 React 与 Blueprint（不打包 UI 框架），提供 English 与简体中文界面，适配明暗主题。禁用后它添加的一切都会被移除。经过单元测试与真实 Roam graph 中的端到端测试。

## 许可

MIT © 2026 Michael Zhang (dragonforce2010)
