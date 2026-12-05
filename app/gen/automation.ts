/**
 * 自动化任务生成器：profile.json 的 autoTasks → 实例的 automation.json。
 *
 * 一层一个：只读一个源（profile.autoTasks）、只写一个位置（automation.json）。
 * 校验复用 autopilot 的 validateTask，source of truth 与运行时一致。
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateTask, type AutomationTask } from '../src/autopilot.ts'
import { recordGenerator } from './store.ts'

const dir = process.argv[2]
if (dir === undefined) throw new Error('用法：node app/gen/automation.ts <实例目录>')

const profilePath = join(dir, 'profile.json')
const profile = JSON.parse(readFileSync(profilePath, 'utf8')) as { autoTasks?: unknown }
const tasks: AutomationTask[] = Array.isArray(profile.autoTasks) ? (profile.autoTasks as AutomationTask[]) : []
for (const task of tasks) validateTask(task, profilePath)

const file = join(dir, 'automation.json')
writeFileSync(file, `${JSON.stringify({ tasks }, null, 2)}\n`)
recordGenerator(dir, 'automation', 'automation-v0')
console.log(`automation: ${tasks.length} 个任务 → ${file}`)
