/**
 * @aih/instance-loader：读实例目录，提供 ctx.aihInstance。
 * 同步读取并立即 provide，避免其它插件等待未就绪的服务。
 *
 * 形状校验：文件缺失/JSON 非法/关键字段类型不对都带文件名报错，
 * 不让作品在「看起来在跑、其实没有约束」的状态下继续。
 * unlock.json 与素体同口径（可选，缺了用默认规则）。
 */

import { readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

export const name = 'aih-instance-loader'
export const inject = []

export function apply(ctx, config) {
  // 实例目录：环境变量优先，其次 config.dir；相对路径按启动目录解析（换机器/换实例不必改代码）
  const configured = process.env.AIH_INSTANCE_DIR ?? config.dir
  if (typeof configured !== 'string' || configured.trim() === '') {
    throw new Error('实例目录未配置：设置 AIH_INSTANCE_DIR 或 profile 里的 config.dir')
  }
  const dir = isAbsolute(configured) ? configured : resolve(process.cwd(), configured)
  const read = (file) => {
    let text
    try {
      text = readFileSync(join(dir, file), 'utf8')
    } catch (error) {
      throw new Error(`实例文件读取失败 ${file}：${String(error?.message ?? error)}`)
    }
    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`实例文件不是合法 JSON：${file}`)
    }
  }
  const readOptional = (file) => {
    try {
      return read(file)
    } catch (error) {
      if (String(error?.message ?? '').includes('ENOENT')) return undefined
      throw error
    }
  }
  const requireArray = (value, file, field) => {
    if (!Array.isArray(value)) throw new Error(`实例文件 ${file} 的 ${field} 必须是数组`)
    return value
  }

  const prompt = read('prompt.json')
  requireArray(prompt?.segments, 'prompt.json', 'segments')
  const toolsets = read('toolsets.json')
  requireArray(toolsets?.toolsets, 'toolsets.json', 'toolsets')
  const order = read('order.json')
  requireArray(order?.order, 'order.json', 'order')
  const state = read('state.json')
  if (state?.current !== undefined && !Array.isArray(state.current)) {
    throw new Error('实例文件 state.json 的 current 必须是数组')
  }
  const unlock = readOptional('unlock.json')
  if (unlock !== undefined) {
    requireArray(unlock?.rules, 'unlock.json', 'rules')
    if (unlock.pinned !== undefined && !Array.isArray(unlock.pinned)) {
      throw new Error('实例文件 unlock.json 的 pinned 必须是数组')
    }
  }

  // 自动化任务：生成器产物（automation.json）+ 运行期追加（automation.extra.json）
  // 两处都并入 aihInstance，调度器只认这一份，不再自己读实例目录
  const automationTasks = []
  for (const [file, value] of [
    ['automation.json', readOptional('automation.json')],
    ['automation.extra.json', readOptional('automation.extra.json')],
  ]) {
    if (value === undefined) continue
    if (!Array.isArray(value?.tasks)) throw new Error(`实例文件 ${file} 的 tasks 必须是数组`)
    automationTasks.push(...value.tasks)
  }

  const instance = { dir, prompt, toolsets, order, state, unlock, automation: { tasks: automationTasks } }
  ctx.provide('aihInstance', instance)
  ctx.logger?.info?.('[aih-instance] loaded：%d 段 / %d 套件 / %d 个自动任务',
    instance.prompt.segments.length, instance.toolsets.toolsets.length, automationTasks.length)
}
