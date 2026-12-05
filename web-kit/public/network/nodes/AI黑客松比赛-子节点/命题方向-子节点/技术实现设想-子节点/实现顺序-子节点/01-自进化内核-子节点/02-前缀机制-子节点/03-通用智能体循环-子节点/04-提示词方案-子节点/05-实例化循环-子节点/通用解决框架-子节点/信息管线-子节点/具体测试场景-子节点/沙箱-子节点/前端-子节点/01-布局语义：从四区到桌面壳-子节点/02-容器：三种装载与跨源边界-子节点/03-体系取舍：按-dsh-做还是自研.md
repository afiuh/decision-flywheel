# 03 体系取舍：按 dsh 做还是自研

**父级**：[02-容器：三种装载与跨源边界](../02-容器：三种装载与跨源边界.md)

## 状态
✅ 已定（2026-12-05，基于 dsh 客户端源码调查）

## 这个节点要做什么

回答「前端要不要照搬 dsh 的 UI 插件体系」。这个问题在 02 之后才成立：容器已经证明能复用任意模块，接下来要决定装配层是否也换成 dsh 的。

## 父约束

- 01 的桌面壳已能跑；02 的容器已能装现成模块。
- 前端根要求 48h 内可演示、可兜底。
- 项目 01 节点已定：作品自带内核源码，不依赖 dsh npm。

## 推演

### 调查（读 dsh 检出源码，版本 0.2.3-alpha.3）

- 客户端是**插件图应用**：`package.json` 的 `dsh.client` 声明 + `lib/client.js`（`window.__ModuleLoader__.load({id, factory})`）+ 宿主半侧组合 `window.__DSH_BOOT__` + `/plugins` 提供 bundle。
- 扩展靠 **slot 注册**：五种 kind（single/list/keyed/chain/hoc）、注册即认领、`tool.call.toolview` 按工具名分派（已注册 70+）。
- 启动有**审计**：`boot-client.ts` 硬编码 8 个必需 entry（modules、session-controller、renderer、layout、session、session-status、chat、sidebar），未激活即拒绝启动。

### 一次被纠正的误判

我最初把「搬 Cordis 装配」列为成本，并把「与 01 取舍冲突」当作理由。被纠正：**作品内核本来就是 Cordis 装配**（83 包自带领内核 + profile + 五个 @aih 插件），Cordis 不是要新搬的东西。真正的成本只在 client 层。

### 重新估：最小组合走不通

- 只装 modules/renderer/layout + 我们的窗口，会被必需名单拒绝（session、session-status、chat、sidebar 都是必需的）。
- 装齐这 8 个条目 → 连带 api-session-controller（双半）、ui-session、ui-conversation、ui-sidebar、connection、store…；Host 侧还要 session-controller/workspace-controller 等 API 服务，否则 client model 连不上。
- 也就是说：**「只移植机制」在 dsh 体系里不成立，机制与「Session 应用骨架」绑定**。

### 三条出路与判断

1. 改必需名单（我们自带源码，能改；改上游、升级冲突）。
2. 装齐并补 host API（= 移植整个应用骨架，48h 内不可行）。
3. 自己写 boot 变体（壳归我们，等于 fork 启动层）。
→ 三条路的共同点是「都在为别人的应用骨架付代价」，而我们的作品不是 dsh 应用。

### 决策

**不搬运行时，借语义**：

- 借（自己实现）：类型 manifest、命名挂载点、`setup/dispose` 生命周期、主题 token 思路。
- 不借：模块表、WebBootGraph、启动审计、Cordis 服务注入、release 校验。
- 渲染自己写，守住三条：安全挂载点（`main` keyed 式）、`ctx.effect` 式清理、`.aih-*` 命名空间。

### 沉淀的参考面（用于 04–07 的实现）

i3（split container 的 tabbed/stacked）、tmux（布局字符串）、wmkit（可序列化状态机、保活、undo）、dockview（组与序列化）、VS Code webview（iframe 主题注入 + postMessage）、qiankun/Shadow DOM（隔离边界）。

## 验证

- 我们的最小路径（自研机制）已在 04–07 全程实测通过；dsh 体系路径只做了源码级验证，未在本作品内落地。
- 兜底保留：iframe 入口与自壳并存。

## 回压给下一层的问题

机制四件套里先做哪件？——依赖关系决定顺序：持久化 → 挂载点 → 生命周期 → 共享状态。

## 下一级

四件套并列（同属「机制怎么长」这一问题），不是链；依赖只体现在验证顺序：

- [04 持久化：信封与校验修复](./04-持久化：信封与校验修复.md)
- [05 挂载点：三个点与注册即认领](./05-挂载点：三个点与注册即认领.md)
- [06 生命周期：类型声明与主空间保活](./06-生命周期：类型声明与主空间保活.md)
- [07 共享状态：四样与两个面](./07-共享状态：四样与两个面.md)
