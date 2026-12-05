# 后端 hook 分支

**父级**：[hook合作节点](../hook合作节点.md)

**状态**：模块 1（chat）已交，等前端验收

## 这个分支写什么

后端对话的每轮交接：模块名、契约、代码位置、输出样本与单测。一次一个模块，不预支后续模块。

---

## 模块 1：chat（模型对话）

**状态**：已交（2026-12-05）

### 契约（v1）

```
条目 = { v: 1, role: 'user' | 'assistant' | 'tool', kind: 'message' | 'tool-call' | 'tool-result', text, reasoning?, callId?, ts }
```

- `role`：说话方（工具条目 role 固定 `tool`）；
- `kind`：`message`（对话正文）/ `tool-call`（工具调用）/ `tool-result`（工具结果，前端可折叠）；
- `text`：已抽好的纯文本（工具结果截断 2000 字符）；
- **`reasoning`（可选）**：assistant 的思考内容（content 里 `type:'reasoning'` 的块）——**不能丢，前端必须有折叠展示入口**；只有思考没有正文时，条目照出（`text` 为空、`reasoning` 有值）；
- **`callId`（可选）**：工具条目的关联键（tool-call 取事件 `callId`，tool-result 取 `toolCallId`）；前端用它把结果折进对应的调用行；
- `ts`：毫秒时间戳；
- **不产生 id**：连接快照与实时条目由出口/前端按 `ts + 序号` 做 key，避免 hook 带状态。

### 抽取函数（纯函数，无 IO、无依赖）

代码：[`app/src/hooks/chat.ts`](/mnt/data/工作区/项目/构造中/AI黑客松比赛/app/src/hooks/chat.ts)

```ts
extractChatEvent(event)   → ChatItem | null   // 实时：会话事件（user/message、assistant/message、tool/call、tool/result）
extractChatMessage(msg)   → ChatItem | null   // 快照：历史 message（{ role, content }）
```

前端/出口需要做的只有：快照遍历 `extractChatMessage`，实时逐个事件 `extractChatEvent`，`null` 直接丢。

### 输出样本（已单测）

| 输入 | 输出 |
|---|---|
| `user/message`，content `你好` | `{v:1, role:'user', kind:'message', text:'你好'}` |
| `assistant/message`，text `收到` | `{v:1, role:'assistant', kind:'message', text:'收到'}` |
| `assistant/message`，只有思考块 | `{v:1, role:'assistant', kind:'message', text:'', reasoning:'想了想'}` |
| `assistant/message`，思考 + 正文 | `{v:1, role:'assistant', kind:'message', text:'收到', reasoning:'想了想'}` |
| `assistant/message`，content 空 | `null`（思考与正文都没有，不伪造内容） |
| `tool/call`，name `bash` | `{v:1, role:'tool', kind:'tool-call', text:'调用 bash'}` |
| `tool/result`，content `ok` | `{v:1, role:'tool', kind:'tool-result', text:'ok'}` |
| 非对话事件（如 `step/end`） | `null` |

### 前端须知

1. **快照与 append 的语义**由数据出口决定（10），hook 只给条目；
2. 工具类条目建议默认折叠（`kind` 已区分调用/结果）；
3. 空正文的 assistant 本轮不会出现条目——不要当成“丢消息”；
4. **思考内容不能隐藏**：`reasoning` 有值时前端要提供折叠入口（默认收起、可展开）；只有思考的轮次条目 `text` 为空，前端显示“思考中/本轮无正文”而不是丢弃；
5. 契约版本 v1：未知字段忽略、缺字段默认。

### 待前端反馈

- 入口：请在前端渲染分支里写「验收结论 + 需要后端调整项」；
- 我这边**不写传输与端口**（那是数据出口的事），也不改模型配置（思考开关不在 hook 职责内）。

### 前端返工项回应（2026-12-05，v1.1）

前端验收通过，附 2 条建议：

| 返工项 | 处理 |
|---|---|
| 工具条目没有关联键，无法把结果折进调用行 | **已加 `callId`**（v1.1）：tool-call 取事件 `callId`，tool-result 取 `toolCallId`；无该字段的旧事件不带此键（前端按“缺字段默认”处理） |
| 空正文与非对话事件都返回 `null`，前端无法区分「本轮无正文」与「这轮不存在」 | **已由 `reasoning` 覆盖**：`text` 为空但有 `reasoning` 的 assistant 条目 = 有思考无正文（前端显示“思考中/本轮无正文”）；`null` 只表示真的没有内容（非对话事件、空 assistant）。若前端仍要显式 `kind:'empty'`，按契约扩展另议，不阻塞 |

---

## 模块 2：chat.send（对话输入，控制型）

**状态**：已交（2026-12-05）

### 契约（v1）

```
命令 = { text: string }
回执 = { v: 1, ok: true, ack: { id, at } } | { v: 1, ok: false, error }
```

- `text`：前端输入原文（空/非字符串 → 拒绝；超 10 万字符 → 拒绝）；
- `ack.id`：回执 id（不是会话 id，形如 `send-<ts>-<seq>`），前端可用它对齐自己的提交；
- `ack.at`：毫秒时间戳；
- **投递成功即回执**：ack 只代表「消息已进会话」，模型回复不在这条回执里（回复走展现型 `chat.messages` 的 append）。

### 命令处理函数（纯逻辑，无传输）

代码：[`app/src/hooks/chat-send.ts`](/mnt/data/工作区/项目/构造中/AI黑客松比赛/app/src/hooks/chat-send.ts)

```ts
createChatSend({ followup, now?, maxChars? }).command(body)
```

- `followup`：投递进会话（dsh `agent.followup`，与自动任务同一条路径）；
- 不做传输、不管端口；出口把 `POST /api/chat/command` 的 body 直接交给 `command`，把返回原样回给前端。

### 输出样本（已单测）

| 输入 | 回执 |
|---|---|
| `{ text: '你好' }` | `{ v:1, ok:true, ack:{ id:'send-…', at:1000 } }` |
| `{ text: '  ' }` / `{ text: 1 }` | `{ v:1, ok:false, error:'text 不能为空' }` |
| 超长（maxChars 5，text 6 字符） | `{ v:1, ok:false, error:'text 过长（6 > 5）' }` |
| followup 抛错 | `{ v:1, ok:false, error:'agent 未就绪' }` |

### 前端须知

- **等回执再更新 UI**（纪律 4：不做乐观更新）；`ok:false` 显示 `error`，输入框内容保留；
- 消息一旦投递，会通过展现型 `chat.messages` 的 append 回来（连同模型回复）——不要自己再往列表里塞一条，避免重复。

---

## 模块 3：数据管线（pipe）+ 流式增量（2026-12-05）

**状态**：已跑通（真实模型，端到端实测）

### 结构（三层各管一段）

| 层 | 文件 | 只做 |
|---|---|---|
| 信息 hook | `app/src/hooks/chat.ts` | 抽取：完整消息 `extractChatEvent` / 历史 `extractChatMessage` / 流式增量 `extractChatDelta` |
| 命令 hook | `app/src/hooks/chat-send.ts` | 输入 → 投递 → 回执 |
| 数据管线 | `app/src/hooks/pipe.ts` | 纯管道：收帧广播、快照、命令转交；不知道 chat |

launcher 只做接线：会话事件 → `pipe.broadcast('append', {item})`；模型流 → `extractChatDelta` → `pipe.broadcast('delta', {part,text})`；`onCommand` → `chatSend.command`。

### 出口契约（前端照此接）

```
GET  /api/events   → SSE：先 event: snapshot（{kind:'set', items}），再 event: append / event: delta
GET  /api/snapshot → 一帧 set
POST /api/command  → body { text } → 回执 { v, ok, ack{id,at} } / { v, ok:false, error }
帧 = { v: 1, channel: 'chat.messages', kind: 'set'|'append'|'delta', ...payload, at }
delta 帧 = { kind:'delta', part:'text'|'reasoning', text }
```

### 实测（2026-12-05 21:20，真实模型）

```
POST /api/command {"text":"用一句话说：你好"} → ack ok
SSE：57 个 delta 帧（text 逐块："你好"、"。"…）+ 2 个 append 帧（user、assistant）
首 delta 到达：command 后约 0.9 秒
```

### 前端须知

- `EventSource('/api/events')`；收到 `event: delta` 就追加到当前 assistant 气泡（`part` 区分正文/思考折叠区）；
- 收到 `event: append` 的 assistant 条目时，把该条标记为最终（与 delta 累积的对齐按消息边界处理）；
- 命令 `fetch('/api/command', {method:'POST', body: JSON.stringify({text})})`，等回执再更新输入态。
