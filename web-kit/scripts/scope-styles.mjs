/**
 * 把决策网络渲染器的样式作用域化并换成桌面壳的 token：
 * - 删除全局规则（* / html,body,#root / body / :root）
 * - 每条选择器加 `.network-root ` 前缀
 * - 颜色换成 --fg/--bg0/--bg1/--bg3/--line/--muted
 *
 * 用法：node scripts/scope-styles.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs'
import postcss from 'postcss'

const SRC = new URL('../src/network/styles.css', import.meta.url)
const OUT = new URL('../src/network/styles.scoped.css', import.meta.url)

const root = postcss.parse(readFileSync(SRC, 'utf8'))

root.walkRules(rule => {
  const selector = rule.selector.trim()
  if (selector === '*' || selector === 'html, body, #root' || selector === 'body' || selector.startsWith(':root')) {
    rule.remove()
    return
  }
  rule.selectors = rule.selectors.map(part => {
    const sel = part.trim()
    return sel.startsWith('.network-root') ? sel : `.network-root ${sel}`
  })
})

const tokens = {
  '#ffffff': 'var(--bg0)',
  '#fff': 'var(--bg0)',
  '#fbfcfe': 'var(--bg1)',
  '#f7f9fc': 'var(--bg1)',
  '#eef2f7': 'var(--bg3)',
  '#eef3fa': 'var(--bg3)',
  '#f1f5fa': 'var(--bg3)',
  '#e6ecf3': 'var(--line)',
  '#d8e0ea': 'var(--line)',
  '#1c2733': 'var(--fg)',
  '#0f172a': 'var(--fg)',
  '#24313f': 'var(--fg)',
  '#41546b': 'var(--muted)',
  '#5a6f88': 'var(--muted)',
  '#6b7c90': 'var(--muted)',
  '#7a8ba0': 'var(--muted)',
  '#8a9aad': 'var(--muted)',
  '#9db1c9': 'var(--muted)',
  '#c0392b': 'var(--muted)',
  '#4f7cff': 'var(--fg)',
  '#f2f6fb': 'var(--bg3)',
  '#f3f6fa': 'var(--bg3)',
  '#e8eef7': 'var(--bg3)',
  '#e6eeff': 'var(--bg3)',
  '#fdecec': 'var(--bg3)',
  '#e2e9f1': 'var(--line)',
  '#dbe3ee': 'var(--line)',
  '#d5dde8': 'var(--line)',
  '#b9c6d6': 'var(--line)',
  '#cbd5e1': 'var(--line)',
  '#7d92aa': 'var(--muted)',
  '#e2a3a3': 'var(--muted)',
  '#22c55e': 'var(--fg)',
  '#f59e0b': 'var(--fg)',
  '#ef4444': 'var(--fg)',
  '#8fa3bd': 'var(--muted)',
}

let css = root.toString()
for (const [from, to] of Object.entries(tokens)) css = css.split(from).join(to)

writeFileSync(OUT, css + '\n')
console.log('已生成 styles.scoped.css')
