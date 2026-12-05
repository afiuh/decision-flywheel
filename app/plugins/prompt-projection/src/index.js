/**
 * @aih/prompt-projection：把实例 prompt.json 的三段注册为 system 段。
 * 段名加 aih: 前缀，顺序沿用实例的 order（固定、静态，进前缀）。
 *
 * 校验：段名白名单、order 必须是有限数字、text 非空。
 * 单段非法只跳过该段并报错，不连坐其它段（否则整块提示词会一起消失）。
 */

import { sortSegments } from '../../../src/load.ts'

export const name = 'aih-prompt-projection'
export const inject = ['systemPrompt', 'aihInstance']

/** 允许注册的段名（防止数据文件塞入任意 system 段）。 */
const ALLOWED_SEGMENTS = new Set(['identity', 'notes', 'index', 'rules', 'tools'])

export function apply(ctx) {
  const raw = ctx.aihInstance.prompt?.segments
  if (!Array.isArray(raw)) {
    ctx.logger?.error?.('[aih-prompt] prompt.json 的 segments 必须是数组')
    return
  }
  // 先逐段校验（严格：order 必须是数字），合法的再统一排序注册
  const valid = []
  for (const segment of raw) {
    try {
      if (typeof segment?.name !== 'string' || segment.name.trim() === '') {
        throw new Error('段名必须是非空字符串')
      }
      if (!ALLOWED_SEGMENTS.has(segment.name)) {
        throw new Error(`段名 ${segment.name} 不在白名单（${[...ALLOWED_SEGMENTS].join('/')}）`)
      }
      if (!Number.isFinite(segment.order)) {
        throw new Error(`段 ${segment.name} 的 order 必须是有限数字`)
      }
      if (typeof segment.text !== 'string' || segment.text.trim() === '') {
        throw new Error(`段 ${segment.name} 的 text 不能为空`)
      }
      valid.push(segment)
    } catch (error) {
      ctx.logger?.error?.('[aih-prompt] 跳过非法段 %s：%s', String(segment?.name ?? '(无段名)'), String(error?.message ?? error))
    }
  }
  for (const segment of sortSegments(valid)) {
    ctx.effect(() => ctx.systemPrompt.section({
      name: `aih:${segment.name}`,
      order: segment.order,
      text: segment.text,
    }), `aih prompt segment ${segment.name}`)
  }
}
