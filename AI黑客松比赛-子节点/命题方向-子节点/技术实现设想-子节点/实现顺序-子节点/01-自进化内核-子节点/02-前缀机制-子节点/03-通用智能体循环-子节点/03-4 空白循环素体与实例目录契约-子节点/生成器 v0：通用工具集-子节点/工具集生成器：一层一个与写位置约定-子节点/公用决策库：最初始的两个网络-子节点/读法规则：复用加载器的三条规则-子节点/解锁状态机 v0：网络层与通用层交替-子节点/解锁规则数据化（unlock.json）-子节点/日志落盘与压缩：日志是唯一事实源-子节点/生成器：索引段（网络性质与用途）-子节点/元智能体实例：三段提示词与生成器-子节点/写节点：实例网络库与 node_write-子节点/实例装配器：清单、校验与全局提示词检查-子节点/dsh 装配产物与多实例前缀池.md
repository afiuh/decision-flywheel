# dsh 装配产物与多实例前缀池

**父级**：[实例装配器：清单、校验与全局提示词检查](../实例装配器：清单、校验与全局提示词检查.md)

**状态**：**已废弃（2026-12-05 审查后）**——`gen/profile.ts` 与实例 `<实例>/dsh/` 产物已删除。原因：生成版与运行版（手写 `app/profile`）双源漂移且无人消费（toolOrder 停在 13 工具、缺 finish-guard/agent/llm 行）。**装配源定为 `app/profile/cordis.patch.yml`（手写，唯一）**；下文保留作为「生成器产出装配产物」的思路记录，不再执行。

## 这个节点要做什么

把装配清单落成 dsh 能读的产物：每个实例一份 profile 根 `cordis.yml`（空列表）+ `cordis.patch.yml`（行清单）；并验证多实例前缀池在素体层是隔离的。

## 一、装配产物（`app/gen/profile.ts`，已删除）

```
<实例>/dsh/
  cordis.yml          # profile 根：空入口列表（树由 patch 组成）
  cordis.patch.yml    # 行清单：core / ours / instance 三类
```

生成的 patch 结构：

| 段 | 内容 |
|---|---|
| core | `session`、`llm`、`tools`、`tool-registry-native`、`system-prompt`、`agent-loop`、`compaction` |
| ours | `instance-loader`、`toolset-registry`、`unlock-guard`、`prompt-projection`、`prefix-watch`（包名约定 `@aih/*`） |
| instance | `instance-assets`：挂载 prompt/toolsets/order/state/unlock 五个文件 |

`system-prompt` 行显式关闭语义：

```yaml
includeHarnessIdentity: false
includeRuntimeContext: false
personaPrefix: ''
personaSuffix: ''
toolOrder: [<按套件顺序展开的工具名>, '<unlisted-tools>']
```

**注意**：该产物只证明过装配形状；真正的运行配置一直是手写 `app/profile`——这也是删除它的理由（生成物没人消费，就是负债）。

## 二、多实例前缀池验证（素体层）

| 实例 | system | 工具数 | 前缀指纹 |
|---|---|---|---|
| meta-agent | 703 字符 | 12 | `bca76d670b4fea83` |
| sample | 346 字符 | 8 | `b5e0d77315769ea8` |

- 两实例前缀不同 → 各自一个池，不会互相打穿缓存；
- 交叉污染检查：meta 的 system 不含 sample 的身份文本（“经营助手”），反之亦然；
- 同一 sessionId 各跑一轮：两实例状态与日志互不影响（各自 6 条日志、各自推进到 `general`）。

## 三、与位置图的对应

- 前缀池隔离 = 位置图「实例差异只进 patch + 每个实例独立前缀池」的落地；
- 生成物（patch）里 `toolOrder` 与 `toolsets.json` 顺序一致，保证实例内前缀稳定；实例间不同是**设计允许**的（各池独立）。

## 三之一、解锁推进已接（2026-12-05）

`unlock-guard` 不再用静态 `state.current`：

- 监听 `session/event`：`tool/call` 建 `callId → name` 映射；`tool/result` 取 `message.toolCallId`/`isError`，合成素体事件 `{name, ok, mutates}` 追进 `journal`；
- `UnlockMachine` 构造时订阅 journal，状态随事件折叠推进；`ctx.tools.guard` 用机器当前状态判定；
- 真实调用验证（deepseek-flash）：`library_list → open_network → node_list_temp（network-write 成功）` 后 `general` 解锁，随后 `file_apply` 放行成功；再 `node_read` 收尾。

## 三之二、插件级现状与两个已知限制（2026-12-05）

- `@aih` 五个插件已挂载运行（见下节），但**多实例前缀池尚未在插件级验证**——只跑了单实例 `meta-agent`；素体层（`prefix-demo` + `assemble-demo`）验证过 3 实例三前缀隔离；
- **实例路径是硬编码**：`app/profile/cordis.patch.yml` 里 `aih-instance.dir` 写死为本机绝对路径；换机器/换实例要改 patch（后续参数化：从环境变量或 launcher 生成）。

## 四、launcher 跑通（2026-12-05）

用**作品自带内核**（`kernel/dsh-kernel`）起 profile 树成功：

- 内核补齐：按依赖闭包递归复制运行时包，共 **83 包 / 27MB**（启动层 + llm/session/system-prompt/tools/agent/agent-loop/compaction/session-projection 等）；
- workspace：根 `package.json` + `pnpm-workspace.yaml`（`kernel/dsh-kernel/*` + `app`）；
- launcher：`app/src/launcher.ts` —— `loadProfileDirectory → readProfilePatches → boot`，`prepare` 里注入 `profileContext` + `provideCmdline`；
- profile：`app/profile/`（`cordis.yml` 空列表 + `cordis.patch.yml`：timer / llm / session / session-projection / system-prompt / tools / tool-registry-native / agent / agent-loop，system-prompt 关语义）；
- 结果：`[aih] 树已挂载`；`sessions / tools / systemPrompt / agents / loader / llm` 六个服务全部可用。

### agent 跑通一轮（2026-12-05）

在 launcher 里继续验证：`ctx.agents.create` → `agent.followup(userMessage)` 唤醒 → 真实模型回复。

- provider 接线：profile 追加 `deepseek-auth` + `llm-deepseek`（`@deepseek-ai/dsh-llm-deepseek-api-key`，`apiKeyEnv` 默认 `DEEPSEEK_API_KEY`，凭据走 credentials seam / 启动环境）；
- 路由：`provider: 'deepseek-official'`、`model: 'deepseek-flash'`；
- 事件流：`turn/start → step/start → system/message → user/message → request/header → request/context → assistant/message → step/end → turn/end`；
- 模型列表从 `https://api.deepseek.com/models` 加载 2 个模型；assistant 回复含 reasoning 内容（思考模式）。

### @aih 五个插件已挂载运行（2026-12-05）

| 插件 | 作用 | 接缝 |
|---|---|---|
| `instance-loader` | 同步读实例目录，提供 `ctx.aihInstance` | 无 |
| `prompt-projection` | 三段注册为 system 段（`aih:*`） | `ctx.systemPrompt.section()` |
| `toolset-registry` | 12 个工具注册进 `ctx.tools`（JSON Schema → dsh 参数 DSL） | `ctx.tools.register(defineTool)` |
| `unlock-guard` | 越层拒绝（骨架版：静态 current） | `ctx.tools.guard()` |
| `prefix-watch` | `request/header` 变化时提示，不压缩 | `session/event` |

结果：树挂载无警告；会话的 `system/message` 已是实例三段（identity 开头）；agent 一轮真实模型调用正常。

### 踩过的坑（按顺序）

1. 运行时包不在内核 → 按依赖闭包递归复制（只带 lib + package.json）；
2. 测试依赖（`*testkit*`）无法解析 → 清理内核包里的 testkit/test-support 依赖与 devDependencies 中的 `@deepseek-ai/*`；
3. pnpm 拒绝执行构建脚本 → `pnpm install --ignore-scripts`（运行不依赖 esbuild）；
4. profile 行引用的包不在 `app` 依赖里 → 补进 `app/package.json`；
5. 服务等待：`tools ↔ systemPrompt` 循环、缺 `sessionProjections`、缺 `agents` → 补 `session-projection` 行与 `agent` 行后解开；
6. inbox 接口：`agent.inbox.append(target, message)` 的 target 是 `'next-turn'`/`'next-step'`，不是只传消息；
7. 唤醒：直接 append 不会触发轮次，要用 `agent.followup(message)`（或 steer/inject）；
8. 插件里引用 `app/src`：相对路径是 `../../../src/...`（插件在 `app/plugins/<name>/src/`）；
9. 实例加载要**同步 provide**，否则依赖 `aihInstance` 的插件一直 pending；
10. `defineTool` 的 `parameters` 不是 JSON Schema，而是字段名 → 字段 schema 的 DSL，需要转换。

## 四、边界

- dsh 运行时未接：`@aih/*` 插件不存在，patch 只是形状；
- 未验证 dsh 的 `recomposeProfile` 切换实例（多实例共存/切换）；
- `toolOrder` 未包含工具 guidance 段（素体层不产出，接 dsh 工具注册后才有）；
- 前缀池在 dsh 侧靠 profile/preset 隔离，本节点只验证了素体层。

## 下一步（2026-12-05 定）

下一步就是把它跑起来：实现 `@aih/*` 五个插件（instance-loader / toolset-registry / unlock-guard / prompt-projection / prefix-watch）+ 作品 launcher/profile，在 dsh 里挂载并起一个会话。

## 下一级

待展开：实现 `@aih/*` 五个插件；在 dsh 里跑通一次装配与 `recomposeProfile` 切换；验证 dsh 侧前缀池。
