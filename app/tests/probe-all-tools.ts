/**
 * 全量工具冒烟：逐个调一次 + 三个沙箱拒绝用例。
 *
 * 用法：node --experimental-strip-types app/tests/probe-all-tools.ts
 *
 * 只读探针：不跑模型、不起 dsh；从实例目录加载（toolsets.json + impls 实现），
 * 与 dsh 运行时同一份数据。会写实例内的临时文件，结束前清理。
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadInstance } from '../src/load.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const appRoot = join(here, '..')
const inst = join(appRoot, 'instances', 'meta-agent')

const instance = await loadInstance(inst)
const ctx = { step: 1, sessionId: 'all-tools', instanceDir: inst, writableRoots: instance.writableRoots }
const tool = (name: string) => {
  const entry = instance.sets.get(name)
  if (entry === undefined) throw new Error(`工具不存在：${name}`)
  return entry
}

const results: Array<[string, boolean, string]> = []
async function check(name: string, fn: () => Promise<string>, expect?: (out: string) => boolean): Promise<void> {
  try {
    const out = await fn()
    const ok = expect === undefined ? true : expect(out)
    results.push([name, ok, out.replace(/\n/gu, ' ').slice(0, 60)])
  } catch (error) {
    results.push([name, false, `抛错：${(error as Error).message.slice(0, 60)}`])
  }
}
async function expectReject(name: string, fn: () => Promise<string>): Promise<void> {
  try {
    await fn()
    results.push([name, false, '未拦'])
  } catch (error) {
    results.push([name, true, `已拦：${(error as Error).message.slice(0, 50)}`])
  }
}

// 准备业务文件
mkdirSync(join(inst, 'data'), { recursive: true })
writeFileSync(join(inst, 'data', '库存.txt'), '鸡蛋 30 斤\n白菜 10 斤\n')

// ---- network-read ----
await check('library_list', () => tool('library_list').run({}, ctx), out => out.includes('样例企业'))
await check('open_network', () => tool('open_network').run({ network: '样例企业' }, ctx), out => out.includes('样例企业'))
await check('node_read', () => tool('node_read').run({ network: '样例企业', path: '样例企业.md' }, ctx), out => out.includes('父：'))
await check('read_group', () => tool('read_group').run({ network: '样例企业', path: '样例企业-子节点/进货.md' }, ctx), out => out.includes('父'))
await check('history', () => tool('history').run({ network: '样例企业' }, ctx), out => out.length > 0)

// ---- network-write ----
await check('node_write', () => tool('node_write').run({ network: '样例企业', path: '样例企业-子节点/工具测试.md', title: '工具测试', body: 'x' }, ctx), out => out.startsWith('created'))
await check('node_write_temp', () => tool('node_write_temp').run({ network: '样例企业', path: '样例企业-子节点/工具测试.md', title: '工具测试', body: 'y' }, ctx), out => out.startsWith('temp-written'))
await check('node_list_temp', () => tool('node_list_temp').run({}, ctx), out => out.includes('工具测试'))
await check('node_revert_temp', () => tool('node_revert_temp').run({ network: '样例企业', path: '样例企业-子节点/工具测试.md' }, ctx), out => out.startsWith('reverted'))

// ---- general：文件 ----
await check('read', () => tool('read').run({ path: join(inst, 'data', '库存.txt') }, ctx), out => out.includes('鸡蛋'))
await check('write', () => tool('write').run({ path: join(inst, 'data', '入库单.txt'), content: '鸡蛋 30 斤\n' }, ctx), out => out.length > 0)
await check('edit', () => tool('edit').run({ path: join(inst, 'data', '入库单.txt'), edits: JSON.stringify([{ oldText: '鸡蛋 30 斤', newText: '鸡蛋 31 斤' }]) }, ctx), () => readFileSync(join(inst, 'data', '入库单.txt'), 'utf8').includes('31 斤'))
// bash 的 cwd 固定在实例目录：路径写相对实例目录，期望=真实行数
await check('bash', () => tool('bash').run({ command: 'wc -l data/库存.txt' }, ctx), out => /2\s+data\/库存\.txt/u.test(out))
await check('find', () => tool('find').run({ pattern: 'data/*.txt' }, ctx), out => out.includes('库存'))
await check('grep', () => tool('grep').run({ pattern: '鸡蛋', path: 'data' }, ctx), out => out.includes('库存') || out.includes('鸡蛋'))
await check('ls', () => tool('ls').run({ path: 'data' }, ctx), out => out.includes('库存'))

// ---- general：网络/环境/交互 ----
await check('web_fetch', () => tool('web_fetch').run({ url: 'https://example.com' }, ctx), out => out.includes('Example Domain'))
await check('web_search', () => tool('web_search').run({ query: '海南自贸港' }, ctx), out => out.includes('http'))
await check('env_read', () => tool('env_read').run({}, ctx), out => out.includes('instanceDir'))
await check('clock_now', () => tool('clock_now').run({}, ctx), out => out.includes('iso'))

const asked = await tool('ask_user').run({ question: '继续吗？', options: '继续/停' }, ctx)
results.push(['ask_user', asked.includes('已向用户提问'), asked.slice(0, 50)])

const created = await tool('create_instance').run({ name: 'probe-all-inst', network: '样例企业', role: '店长', goal: '测试' }, ctx)
results.push(['create_instance', created.includes('created'), created.split('\n')[0].slice(0, 50)])
rmSync(join(appRoot, 'instances', 'probe-all-inst'), { recursive: true, force: true })

await check('file_apply', () => tool('file_apply').run({ path: join(inst, 'data', '业务.txt'), content: 'x' }, ctx), out => out.includes('applied'))

// ---- 自动任务工具 ----
await check('automation_add', () => tool('automation_add').run({
  id: 'probe-auto', title: '探针任务', prompt: '回一句 ok',
  when: JSON.stringify({ kind: 'every', minutes: 30 }),
}, ctx), out => out.includes('已加自动任务'))
await check('automation_list', () => tool('automation_list').run({}, ctx), out => out.includes('probe-auto'))
// 清理运行期任务（只留生成器产物）
{
  const extraPath = join(inst, 'automation.extra.json')
  try {
    const data = JSON.parse(readFileSync(extraPath, 'utf8')) as { tasks?: Array<{ id: string }> }
    const kept = (data.tasks ?? []).filter(item => item.id !== 'probe-auto')
    if (kept.length === 0) rmSync(extraPath, { force: true })
    else writeFileSync(extraPath, `${JSON.stringify({ tasks: kept }, null, 2)}\n`)
  } catch { /* 没有 extra 文件 */ }
}

// ---- 沙箱拒绝用例 ----
await expectReject('write /etc（拒绝）', () => tool('write').run({ path: '/etc/passwd', content: 'x' }, ctx))
await expectReject('bash rm（拒绝）', () => tool('bash').run({ command: 'rm data/库存.txt' }, ctx))
await expectReject('node_write 穿越（拒绝）', () => tool('node_write').run({ network: '../../../networks/决策网络理论', path: 'x.md', title: 'x' }, ctx))

// ---- 清理 ----
rmSync(join(inst, 'data'), { recursive: true, force: true })
rmSync(join(inst, 'ask'), { recursive: true, force: true })
rmSync(join(inst, 'networks/样例企业/样例企业-子节点/工具测试.md'), { force: true })

let pass = 0
for (const [name, ok, detail] of results) {
  if (ok) pass++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}`)
}
console.log(`\n合计 ${pass}/${results.length}`)
if (pass !== results.length) process.exitCode = 1
