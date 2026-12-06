# 测试成果 · 2026-12-06 首测

## 这是什么

- 被测：具体实例 `椰风小岛-选品执行`（由 D 轮元对话生成；网络 19 节点）
- 模型：deepseek-flash（AIH 实例，port 7361，live 模式）
- 测试方式：前端对话（一条「开始这一期」触发），AI 自主读数据、算账、写节点、出选品单
- 环境：`具体测试环境/数据`（90 天快照，订单 6,755）+ `素材` 6 份

## 目录

| 目录 | 内容 |
|---|---|
| `网络/` | AI 产出/改动的决策网络全树（19 节点 + `交付/第14期选品单-D1-待签.md`） |
| `交付物/` | 第 14 期选品单（D1 待签版） |
| `日志/` | `session-*.jsonl`（工具调用与解锁事件）、`live-7361.log`（launcher/pipe）、`launcher.log` |
| `实例配置/` | prompt / toolsets / order / state / sandbox / instance.json / registry 快照 |

## 本轮观察（待人工评）

1. AI 自主跑了数据（订单/库存/报价/广告/资金），并按「安全库存 10 天 + 覆盖 45 天 = 目标 55 天」出了 15 个 SKU 的处置；
2. 它把选品单写进了 `networks/交付/`——位置不对（交付物应在 `business-data/`），且当时没有删除工具，改不回来；
3. 它用 `node_write_temp` 尝试过改动并 `node_revert_temp` 回滚（日志可见）；
4. 工具集当时只有 4 个网络写工具、无删除；bash 禁 rm——测试中暴露的缺口已在后端补（新增 `delete` 套件）。

## 已知问题（写给后端/前端）

- 前后端状态字段不一致：后端写 `running`，前端只认 `online` → 实例永远显示"离线"（已手工改 registry 绕过）；
- 实例工具集是旧版（5 套件）；后端已新增 `delete/compress/git/renderer`，实例需重生成才吃到新工具。

## 事后发现的关键缺陷（已修）

1. **system 缺少「背景与目标」段**：我加的 `task` 段被 `prompt-projection` 白名单拒绝（白名单只有 identity/notes/index/rules/tools），日志报 `跳过非法段 task`。也就是说**本轮前端测试时，AI 看不到"这一期要出选品单、8 万、45 天窗口"这些背景**——它只看到身份、干活规矩和网络索引。
   → 已把 task 内容并入 `notes` 段，重启后 system 2299 字、含「背景与目标」。
2. 前后端状态字段不一致（`running` vs `online`），实例显示离线；已手工改 registry 绕过。
3. 实例工具集是旧版（26 工具）；后端已到 36 工具（新增 delete/compress/git/renderer）。
