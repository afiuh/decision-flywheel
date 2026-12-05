/**
 * 收口提醒（纯函数）：把「改过业务文件、要写回网络」的提示追加到工具结果末尾。
 *
 * 不注入消息、不改工具语义：只在 post-execute 的 accept 决策上追加一段文本，
 * 模型在工具返回里看到提醒，用户界面上不会多出一条"老员工说的话"。
 */

export const FINISH_REMINDER = '\n\n（提醒：本工具改过业务文件；结束本轮前请用 node_write 把改动整理/写回决策网络——只读、草稿不算写回。）'

export interface ReminderDecision {
  kind?: unknown
  content?: unknown
  value?: unknown
  additionalContexts?: unknown
}

export interface ReminderOptions {
  /** 工具是否成功 */
  isError: boolean
  /** 是否属于「业务写」（general 套件里的 mutates 工具） */
  isBusinessMutates: boolean
}

/** 追加提醒：content 模式在末尾加一个 text 块；value 模式（字符串）直接拼接；其它原样返回。 */
export function appendFinishReminder<T extends ReminderDecision>(decision: T, options: ReminderOptions): T {
  if (options.isError || !options.isBusinessMutates) return decision
  if (decision?.kind !== 'accept') return decision
  if (Array.isArray(decision.content)) {
    return { ...decision, content: [...decision.content, { type: 'text', text: FINISH_REMINDER }] }
  }
  if (typeof decision.value === 'string') {
    return { ...decision, value: decision.value + FINISH_REMINDER }
  }
  return decision
}
