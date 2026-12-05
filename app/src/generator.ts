/**
 * 实例生成器：把一个决策网络 + 岗位描述，生成为一个可独立启动的智能体实例目录。
 *
 * 实例 = 组合应用（不新造基建）：提示词三段 × 工具集 × 顺序 × 状态 × 规则 × 网络副本。
 * 生成器只写数据文件（不认识循环）；素体/插件按目录契约加载。
 * 生成后用 loadInstance 校验，失败就删掉半成品，不留坏实例。
 */

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadInstance } from './load.ts'

/** 公用决策库根目录（与 impls 的 LIBRARY_DIR 同一位置）。 */
const LIBRARY_DIR = fileURLToPath(new URL('../networks', import.meta.url))
/** 项目根：生成器链（app/gen/all.ts）按它定位，避免依赖调用的 cwd。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const ALL_SCRIPT = fileURLToPath(new URL('../gen/all.ts', import.meta.url))

/** 生成一个实例的输入。 */
export interface GenerateInstanceInput {
  /** 实例名（目录名）。 */
  name: string
  /** 所依据的决策网络名。 */
  network: string
  /** 岗位/角色描述（identity 段）。 */
  role: string
  /** 这个实例要达成的目的（identity 段）。 */
  goal: string
  /** 额外注意点（notes 段，可选）。 */
  notes?: string
  /** 实例根目录（app/instances）。 */
  instancesDir: string
  /** 模板实例（提供工具集/顺序/状态/规则），默认 meta-agent。 */
  template?: string
  /** 调用方所在实例目录：网络来源优先取它自己的网络库（实例隔离），其次模板、再公库。 */
  sourceInstanceDir?: string
}

export interface GenerateInstanceResult {
  dir: string
  networkDir: string
  segments: Array<{ name: string; order: number; chars: number }>
  toolsets: string[]
  launch: string
}

/** 实例名白名单：目录名，不含路径分隔符/点开头。 */
function assertInstanceName(name: string): void {
  if (!/^[\w\u4e00-\u9fa5][\w\u4e00-\u9fa5.-]*$/u.test(name) || name === '.' || name === '..') {
    throw new Error(`实例名 ${name} 不合法：只允许字母/数字/中文/下划线/点/横线`)
  }
}

/** 定位网络目录：调用方实例的网络库优先，其次模板实例，最后公用库。 */
function findNetworkDir(network: string, templateDir: string, sourceInstanceDir?: string): string {
  const candidates = [
    ...(sourceInstanceDir === undefined ? [] : [join(sourceInstanceDir, 'networks', network)]),
    join(templateDir, 'networks', network),
    join(LIBRARY_DIR, network),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, `${network}.md`))) return dir
  }
  throw new Error(`找不到网络 ${network}：试过 ${candidates.join(' / ')}`)
}

/**
 * 生成一个可启动的实例目录。
 * @param input - 实例名、网络、岗位、目的、模板实例与输出目录。
 */
export async function generateInstance(input: GenerateInstanceInput): Promise<GenerateInstanceResult> {
  assertInstanceName(input.name)
  const template = input.template ?? 'meta-agent'
  const templateDir = join(input.instancesDir, template)
  if (!existsSync(templateDir)) throw new Error(`模板实例不存在：${templateDir}`)

  const networkDir = findNetworkDir(input.network, templateDir, input.sourceInstanceDir)
  const outDir = join(input.instancesDir, input.name)
  // 生成即独立：同名实例已存在就拒绝重建——实例的迭代成果不由元对话抹掉
  if (existsSync(outDir)) {
    throw new Error(`实例 ${input.name} 已存在且已独立：元对话只负责生成，不重建/不改写已生成的实例；请换一个实例名`)
  }

  try {
    mkdirSync(join(outDir, 'networks'), { recursive: true })

    // 1) 网络副本：实例独立拥有自己可写的网络库
    cpSync(networkDir, join(outDir, 'networks', input.network), { recursive: true })

    // 2) 提示词与工具集的输入源：profile.json（人写的判断）+ 网络副本
    const templateProfile = JSON.parse(readFileSync(join(templateDir, 'profile.json'), 'utf8')) as {
      identity: { boundaries: string[] }
      notes: string[]
      layers?: string[]
      initial?: string[]
      unlock?: unknown
    }
    const profile = {
      identity: {
        role: input.role,
        purpose: input.goal,
        boundaries: templateProfile.identity.boundaries,
      },
      notes: [
        ...templateProfile.notes,
        ...(input.notes === undefined || input.notes.trim() === '' ? [] : [input.notes.trim()]),
      ],
      writableRoots: templateProfile.writableRoots ?? ['.'],
      ...(templateProfile.layers === undefined ? {} : { layers: templateProfile.layers }),
      ...(templateProfile.initial === undefined ? {} : { initial: templateProfile.initial }),
      ...(templateProfile.unlock === undefined ? {} : { unlock: templateProfile.unlock }),
    }
    writeFileSync(join(outDir, 'profile.json'), JSON.stringify(profile, null, 2) + '\n')

    // 3) 顺序/状态/规则：沿用模板（它们的生成器未做，见 05 节点）
    for (const file of ['order.json', 'state.json', 'unlock.json']) {
      writeFileSync(join(outDir, file), readFileSync(join(templateDir, file), 'utf8'))
    }


    // 4) 元信息（先写；生成器随后把自己的标签追加进 generators）
    writeFileSync(join(outDir, 'instance.json'), JSON.stringify({
      name: input.name,
      kind: 'instance',
      version: 1,
      generatedAt: new Date().toISOString(),
      note: `${input.role}：${input.goal}`,
      network: input.network,
      generators: {},
    }, null, 2) + '\n')

    // 5) 生成器产出工具集与提示词（一层一个/一段一个，靠写位置串接）
    // 用绝对路径 + 固定 cwd：从任何目录调用（npm script、工具实现、launcher）都能跑
    execFileSync('node', [ALL_SCRIPT, outDir, input.network], { stdio: 'inherit', cwd: REPO_ROOT })

    // 5) 校验：生成物必须能被加载器吃下（坏实例不留盘）
    const loaded = await loadInstance(outDir)
    const promptFile = JSON.parse(readFileSync(join(outDir, 'prompt.json'), 'utf8')) as {
      segments: Array<{ name: string; order: number; text: string }>
    }
    return {
      dir: outDir,
      networkDir: join(outDir, 'networks', input.network),
      segments: promptFile.segments.map(segment => ({ name: segment.name, order: segment.order, chars: segment.text.length })),
      toolsets: loaded.sets.names(),
      launch: `AIH_INSTANCE_DIR=${outDir} node app/src/launcher.ts`,
    }
  } catch (error) {
    rmSync(outDir, { recursive: true, force: true })
    throw error
  }
}
