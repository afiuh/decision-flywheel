# 解锁规则数据化（unlock.json）

**父级**：[解锁状态机 v0：网络层与通用层交替](../解锁状态机%20v0：网络层与通用层交替.md)

**状态**：已跑通（2026-12-05）；第二版按**会话日志事件**匹配

## 这个节点要做什么

规则从代码里解耦：代码只留编译器，规则是实例目录里的数据。换 `unlock.json` 就换解锁机制；匹配对象是真实会话日志事件（`tool/result` 等），不再需要自造事件字段。

## 一、数据形状

```json
{
  "pinned": ["network-read"],
  "rules": [
    { "id": "network-write-opens-general",
      "when": { "type": "tool/result", "set": "network-write", "ok": true },
      "then": { "add": ["general"] } },
    { "id": "general-mutation-returns-to-network",
      "when": { "type": "tool/result", "set": "general", "ok": true, "mutates": true },
      "then": { "allow": ["network-write"] } }
  ]
}
```

`when`（字段全给即 AND）：

| 字段 | 含义 | 来源 |
|---|---|---|
| `type` | 事件类型（DSH 词汇：`tool/result`、`tool/call`、`assistant/message`…） | 日志事件 |
| `name` | 工具名 | 事件 `data.name` |
| `set` | 工具所属套件 | 由 `name` 查 `ToolSets` |
| `mutates` | 是否改外部现实 | 工具元数据（`toolsets.json` 的 `mutates`） |
| `ok` | 结果是否成功 | 事件 `data.ok` |

`pinned`：永远解锁的套件（阅读层），任何规则都不能锁它。

`then`：`allow`（替换当前集合）/ `add`（增量，不关闭现有层）/ `remove`（增量）。默认规则用 `add`：network 成功只追加 general，保证一轮内能连续读网络。
规则按数组顺序应用，后命中覆盖前结果。

**语义贴日志**：规则写“哪类事件、哪个工具/套件、成功与否”，不需要写“我自定义的 UnlockEvent 字段”；`set` / `mutates` 由机器补上下文，数据不必写工具名。

## 阶段（phase，2026-12-05）

- `read`（初始）：读网络成功即可解锁 general——起点不必先写一条记录；
- `must-write`：动过文件（general 的 mutates 工具成功）后进入；此时读网络**不再**解锁 general，必须用网络写工具（node_write 等）解锁，并回到 `read`；
- 规则字段：`when.phase`（只在给定阶段命中）、`then.setPhase`（命中后切换阶段）；编译期校验只接受 `read` / `must-write`；
- 默认规则（`defaultRuleData`）与三实例 `profile.unlock` 同步为三条：读解锁 / 写解锁+回 read / mutates 收回+进 must-write；
- 行为级验证：读→解锁；bash（mutates）→收回+must-write；再读不解锁；node_write→解锁+read；再读解锁。

## 二、编译器（`app/src/unlock-rules.ts`）

- `compileRules(data, knownSets)`：数据 → 状态机规则函数；
- 编译期校验：`id` 非空、`when.set` 与 `then` 引用的套件必须存在——写错的规则直接报错；
- `defaultRuleData()`：默认规则同样是数据形态，无 `unlock.json` 时编译它。

## 三、验证（行为级，2026-12-05）

同一串日志事件（`node_read` → `clock_now` → `file_apply`），三份数据三种序列：

| 数据 | 序列结果 |
|---|---|
| A 默认 | `[network]→[general]` → 不变 → `[network]` |
| B 通用层任何成功回网络层 | `[network]→[general]` → `[network]` → `[network]` |
| C 按工具名匹配（`name: file_apply`） | `[network]→[general]` → 不变 → `[network]` |

编译校验：`规则 bad 的 then 引用了不存在的套件 nope`。

## 四、predicate 兜底（2026-12-05）

数据表达不了的复杂条件：`RuleData.predicate` 写注册名，`compileRules(data, knownSets, predicates)` 传入代码判断表；未注册直接报错（`规则 q 引用了未注册的 predicate：nope`）。

示例：`any-general-result`（任意通用层结果 → 回网络层），注册后规则生效、未注册即报错。

## 五、边界

- 简单条件走数据；复杂条件需先在代码里注册 predicate；
- 无优先级字段，只有数组顺序；
- 事件流在内存，未接 DSH Session；
- `then` 只做整集合操作，没有“锁定但只读”的层级。

## 下一级

- [日志落盘与压缩：日志是唯一事实源](./日志落盘与压缩：日志是唯一事实源.md)
