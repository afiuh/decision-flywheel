/**
 * 实例装配器：把一个实例目录装配成一份可核对的装配清单，并做装配校验。
 *
 * 装配 = 插件行 + 实例资产 + 校验。产出可落盘（assembly.json），供装配/审计使用。
 *
 * 关键检查：system 的每一个字符都必须来自本实例的 prompt.json——不存在跨实例、
 * 跨 preset 的全局提示词；实例差异只存在于实例目录，母体与插件不随实例变化。
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sortSegments, type Instance } from './load.ts'

/** 允许的提示词段名：多一个都算越界（防止偷偷注入全局段）。 */
const ALLOWED_SEGMENTS = new Set(['identity', 'notes', 'index'])

export interface SegmentTrace {
  name: string
  order: number
  chars: number
  /** 来源：永远是本实例的 prompt.json */
  source: string
}

export interface CheckResult {
  id: string
  ok: boolean
  detail: string
}

export interface AssemblyRow {
  id: string
  kind: 'core' | 'ours' | 'instance'
  note: string
}

export interface AssemblyPlan {
  instance: string
  kind: string
  rows: AssemblyRow[]
  trace: { systemChars: number; segments: SegmentTrace[] }
  checks: CheckResult[]
  ok: boolean
}

interface PromptFile {
  segments: { name: string; order: number; text: string }[]
}

interface InstanceFile {
  name: string
  kind?: string
}

/** 插件行清单（对应运行框架位置图；core 为 DSH 现成，ours 为自研，instance 为实例配置）。 */
export function assemblyRows(): AssemblyRow[] {
  return [
    { id: 'session', kind: 'core', note: '会话日志（append-only，落盘/恢复）' },
    { id: 'llm', kind: 'core', note: '模型路由与适配器' },
    { id: 'tools', kind: 'core', note: '工具注册表与执行流水线' },
    { id: 'system-prompt', kind: 'core', note: '提示词段组装' },
    { id: 'agent-loop', kind: 'core', note: '轮子：模型调用 → 工具 → 追加' },
    { id: 'compaction', kind: 'core', note: '压缩（替换事件遮蔽）——当前 profile 未装载，压缩走 DSH 精炼机制' },
    { id: 'instance-loader', kind: 'ours', note: '读实例目录（prompt/toolsets/order/state/unlock）' },
    { id: 'toolset-registry', kind: 'ours', note: '按套件注册工具全集，顺序固定' },
    { id: 'unlock-guard', kind: 'ours', note: '事件折叠出的解锁判定（tools/pre-execute）' },
    { id: 'prompt-projection', kind: 'ours', note: '静态段 + 尾部提示' },
    { id: 'prefix-watch', kind: 'ours', note: '前缀指纹变化 → 提示人压缩（不自动）' },
    { id: 'finish-guard', kind: 'ours', note: '结束判定（agent/turn-stopping）' },
    { id: 'instance-assets', kind: 'instance', note: '本实例目录：prompt/profile/toolsets/order/state/unlock' },
  ]
}

export async function assemble(instance: Instance): Promise<AssemblyPlan> {
  const prompt = JSON.parse(await readFile(join(instance.dir, 'prompt.json'), 'utf8')) as PromptFile
  const meta = JSON.parse(await readFile(join(instance.dir, 'instance.json'), 'utf8')) as InstanceFile
  const segments = sortSegments(prompt.segments)

  const trace: AssemblyPlan['trace'] = {
    systemChars: instance.system.length,
    segments: segments.map(segment => ({
      name: segment.name,
      order: segment.order,
      chars: segment.text.length,
      source: `${instance.dir}/prompt.json#${segment.name}`,
    })),
  }

  const checks: CheckResult[] = []

  // 1. 段名只允许集合（防偷偷注入全局段）
  const unknown = segments.filter(segment => !ALLOWED_SEGMENTS.has(segment.name)).map(segment => segment.name)
  checks.push({
    id: 'segment-names',
    ok: unknown.length === 0,
    detail: unknown.length === 0 ? '段名均在允许集合内（identity/notes/index）' : `出现越界段：${unknown.join(',')}`,
  })

  // 2. 三段齐全
  const missing = [...ALLOWED_SEGMENTS].filter(name => !segments.some(segment => segment.name === name))
  checks.push({
    id: 'segment-complete',
    ok: missing.length === 0,
    detail: missing.length === 0 ? 'identity / notes / index 齐全' : `缺段：${missing.join(',')}`,
  })

  // 3. 无全局提示词：system 必须能被本实例的段 + 固定分隔符精确重建
  const rebuilt = segments
    .map(segment => segment.text.trim())
    .filter(text => text !== '')
    .join('\n\n')
  checks.push({
    id: 'no-global-prompt',
    ok: rebuilt === instance.system,
    detail: rebuilt === instance.system
      ? `system ${instance.system.length} 字符可由本实例 prompt.json 的段 + 固定分隔符精确重建，无全局来源`
      : `重建不一致：system ${instance.system.length} 字符，段重建 ${rebuilt.length} 字符——存在其它来源`,
  })

  // 4. 工具集闭合
  const tools = instance.sets.allTools()
  checks.push({
    id: 'toolsets',
    ok: tools.length > 0,
    detail: `套件 ${instance.sets.names().join(' / ')}；工具 ${tools.length} 个`,
  })

  // 5. 解锁初值与规则（规则编译时已校验套件存在）
  const state = instance.machine.state()
  checks.push({
    id: 'unlock',
    ok: state.current.length > 0,
    detail: `初始可用 ${state.current.join(',') || '（无）'}；运行时由事件日志推进`,
  })

  // 6. 实例差异只存在于实例目录：实例资产必须齐全（缺文件装配不成立）
  {
    const required = ['prompt.json', 'toolsets.json', 'order.json', 'state.json']
    const missingAssets: string[] = []
    for (const file of required) {
      try {
        await readFile(join(instance.dir, file), 'utf8')
      } catch {
        missingAssets.push(file)
      }
    }
    checks.push({
      id: 'instance-assets',
      ok: missingAssets.length === 0,
      detail: missingAssets.length === 0
        ? `实例资产齐全：${required.join(' / ')}（目录 ${instance.dir}）`
        : `实例目录缺文件：${missingAssets.join(' / ')}`,
    })
  }

  // 7. profile 实际加载的行要覆盖装配清单里的 ours 行（清单不能写一套、运行时跑另一套）
  {
    const patchPath = join(instance.dir, '..', '..', 'profile', 'cordis.patch.yml')
    let profileNames: string[] = []
    try {
      const text = await readFile(patchPath, 'utf8')
      profileNames = [...text.matchAll(/name:\s*'([^']+)'/gu)].map(match => match[1] ?? '')
    } catch {
      profileNames = []
    }
    const ours = assemblyRows().filter(row => row.kind === 'ours')
    const missingRows = profileNames.length === 0
      ? ours.map(row => row.id)
      : ours.filter(row => !profileNames.some(name => name.includes(row.id))).map(row => row.id)
    checks.push({
      id: 'profile-rows',
      ok: missingRows.length === 0,
      detail: profileNames.length === 0
        ? `读不到 profile（${patchPath}），无法核对 rows`
        : missingRows.length === 0
          ? `profile 加载 ${profileNames.length} 行，ours ${ours.length} 行全部命中`
          : `profile 缺少 rows：${missingRows.join(' / ')}`,
    })
  }

  return {
    instance: meta.name,
    kind: meta.kind ?? 'instance',
    rows: assemblyRows(),
    trace,
    checks,
    ok: checks.every(check => check.ok),
  }
}
