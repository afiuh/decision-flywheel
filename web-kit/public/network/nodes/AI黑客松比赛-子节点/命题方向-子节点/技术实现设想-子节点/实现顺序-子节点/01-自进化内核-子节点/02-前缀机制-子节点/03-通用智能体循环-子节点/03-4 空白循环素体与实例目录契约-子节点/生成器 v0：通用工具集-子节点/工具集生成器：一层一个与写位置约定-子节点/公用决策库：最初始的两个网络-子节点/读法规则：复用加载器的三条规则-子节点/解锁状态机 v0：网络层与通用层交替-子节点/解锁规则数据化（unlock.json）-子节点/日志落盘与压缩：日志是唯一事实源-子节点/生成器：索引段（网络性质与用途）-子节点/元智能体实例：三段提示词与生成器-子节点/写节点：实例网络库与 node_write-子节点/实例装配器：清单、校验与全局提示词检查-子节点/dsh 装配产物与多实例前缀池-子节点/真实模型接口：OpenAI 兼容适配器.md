# 真实模型接口：OpenAI 兼容适配器

**父级**：[dsh 装配产物与多实例前缀池](../dsh%20装配产物与多实例前缀池.md)

**状态**：已真实跑通（2026-12-05，deepseek-flash，思考模式 effort=max）

## 这个节点要做什么

把素体的假模型换掉：实现 DeepSeek OpenAI 兼容格式的聊天适配器，让素体能真实调用模型；key 由人通过环境变量提供（测试 key 用完即删），代码不读也不存密钥。

## 一、接口事实（按官方 2026 版文档核对）

| 项 | 值 |
|---|---|
| 端点 | `POST https://api.deepseek.com/chat/completions`（**没有 `/v1`**） |
| 模型名 | `deepseek-flash`（V4.1-Flash-1017）、`deepseek-v4-pro`（V4-Pro-0813） |
| 旧名 | `deepseek-chat` / `deepseek-reasoner` 已停用 |
| 思考模式 | 默认开启；`thinking: {type}`；`reasoning_effort: none/low/high/max` |
| 思考模式限制 | 不支持 temperature；`tool_choice` 只支持 auto/none |
| 工具调用 | 带 `tools` 时后续轮次必须回传 `reasoning_content` |
| `tool_calls` 元素 | **必须带 `type: 'function'`**（缺了会 422） |

## 二、适配器（`app/src/model.ts`）

- 请求体：`model`、`messages`、`tools`、`tool_choice: 'auto'`、`thinking: {type}`；思考开启带 `reasoning_effort`、不带 temperature；
- `tool_calls` 元素含 `id` / `type: 'function'` / `function`；
- 响应解析：content / tool_calls（arguments JSON 解析）/ reasoning_content；
- `AIH_DEBUG=1` 时打印请求摘要与 `usage`（含 `prompt_cache_hit_tokens`）；
- 超时 `AbortSignal.timeout`（默认 120s）。

## 三、配置（环境变量）

| 变量 | 默认 |
|---|---|
| `AIH_API_KEY` / `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` | — |
| `AIH_BASE_URL` | `https://api.deepseek.com` |
| `AIH_MODEL` | `deepseek-flash` |
| `AIH_THINKING` | `enabled`（默认开思考；`disabled` 才关闭） |
| `AIH_REASONING_EFFORT` | `max`（low / high / max） |
| `AIH_TEMPERATURE` / `AIH_MAX_TOKENS` / `AIH_TIMEOUT_MS` / `AIH_DEBUG` | — |

## 四、真实调用结果（2026-12-05）

命令：`AIH_API_KEY=<测试key> AIH_DEBUG=1 node app/src/real-demo.ts`

```
step 1: 可用=[network] messages=1 prefix=bca76d670b4fea83
  usage: prompt_tokens=1711 cache_hit=1536 miss=175
  → 模型调用 open_network（network 层，已解锁）→ 成功
step 2: 可用=[general] messages=3 prefix=bca76d670b4fea83   ← 解锁已发生
  usage: prompt_tokens=2316 cache_hit=1664 miss=652
  → 模型收尾：“已打开「通用问题框架」并读到根节点。”
结果：done steps=2
```

验证到的事：

1. 真实模型**能按工具定义调用** `open_network`；
2. **解锁节奏生效**（`network → general`）；
3. **前缀稳定**（两步指纹 `bca76d670b4fea83` 相同）；
4. **前缀缓存有效**（第一次 1536/1711、第二次 1664/2316 命中）。

## 四之二、思考模式（effort=max）的第二次调用

规则改增量、思考强度改 max 后重跑：

```
初始可用: network
step1: 可用=[network] → open_network 成功 → 可用=[network,general]（增量，不再关掉网络层）
step2: 可用=[network,general] → 收尾
usage: 1536/1736（首次）、1792/2426（第二次）
```

思考模式下 assistant 的 content 常为空（内容在 reasoning_content），日志里表现为空的 assistant/message；reasoning_content 会随历史回传。

## 五、踩到并修掉的两个坑

1. **422 `missing field type`**：`tool_calls` 元素缺 `type: 'function'` —— 补上即通；
2. **思考模式回传**：带 tools 时历史 `reasoning_content` 必须回传（我们默认关闭思考，打开时会回传）。

## 六、观察到的行为（待调）

模型读根后直接收尾，没有按要求“用一句话说明它要求你怎么展开问题”——提示词引导不足（notes 里没有“读完根要总结并继续”的要求）。下一轮可调 `profile.json` 的 notes 或在 identity 里加“每次读完后用一句话总结再继续”。

## 七、边界

- 未做流式；未做重试/退避；未接 Anthropic 原生；一个实例一套模型配置。
