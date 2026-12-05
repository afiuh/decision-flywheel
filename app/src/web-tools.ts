/**
 * 网络工具：web_fetch（抓页面正文）与 web_search（DuckDuckGo HTML 检索）。
 *
 * 只读、走 general 层；输出截断到可读长度。网络失败时给出明确错误，不静默返回空。
 */

type ToolCtx = {
  step: number
  sessionId?: string
  instanceDir?: string
  writableRoots?: readonly string[]
}

interface WebEntry {
  description: string
  parameters: Record<string, unknown>
  toolset?: string
  mutates?: boolean
  run: (args: unknown, ctx: ToolCtx) => Promise<string>
}

const MAX_FETCH_CHARS = 8000
const MAX_SEARCH_RESULTS = 8

function asRecord(args: unknown): Record<string, unknown> {
  return (args ?? {}) as Record<string, unknown>
}

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`参数 ${field} 需要一个非空字符串`)
  return value.trim()
}

/** HTML → 可读文本：去脚本/样式/标签，收敛空白，解码常见实体。 */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/\s+/gu, ' ')
    .trim()
}

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'

async function fetchWithLimit(url: string, timeoutMs = 20_000, headers: Record<string, string> = {}): Promise<string> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`URL 不合法：${url}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`只允许 http/https：${url}`)
  }
  let response: Response
  try {
    response = await fetch(parsed, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': BROWSER_UA, ...headers },
    })
  } catch (error) {
    throw new Error(`抓取失败：${(error as Error).message}`)
  }
  if (!response.ok) throw new Error(`抓取失败 HTTP ${response.status}：${url}`)
  return response.text()
}

export const WEB_TOOL_ENTRIES: Record<string, WebEntry> = {
  web_fetch: {
    description: '抓取一个网页并返回可读正文（去标签，截断到 8000 字符；只允许 http/https）',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '要抓取的网页地址（http/https）' },
      },
      required: ['url'],
    },
    toolset: 'general-read',
    mutates: false,
    run: async (args) => {
      const url = asString(asRecord(args).url, 'url')
      const html = await fetchWithLimit(url)
      const text = htmlToText(html)
      return text.length > MAX_FETCH_CHARS
        ? `${text.slice(0, MAX_FETCH_CHARS)}\n…（已截断，原 ${text.length} 字符）`
        : text
    },
  },

  web_search: {
    description: '搜索网页（Bing），返回前 8 条标题与链接；拿到链接后再用 web_fetch 读正文',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词' },
      },
      required: ['query'],
    },
    toolset: 'general-read',
    mutates: false,
    run: async (args) => {
      const query = asString(asRecord(args).query, 'query')
      // DuckDuckGo 在本机不可达，改用 Bing 的 HTML 结果页；Bing 会限流，解析空时退避重试一次
      const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}`
      let results: Array<{ title: string; url: string }> = []
      for (let attempt = 1; attempt <= 2; attempt++) {
        const html = await fetchWithLimit(url)
        const pattern = /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/giu
        for (const match of html.matchAll(pattern)) {
          const target = match[1] ?? ''
          const title = htmlToText(match[2] ?? '')
          if (!target.startsWith('http') || title === '') continue
          results.push({ title, url: target })
          if (results.length >= MAX_SEARCH_RESULTS) break
        }
        if (results.length > 0) break
        if (attempt === 1) await new Promise(resolve => setTimeout(resolve, 1500))
      }
      if (results.length === 0) {
        throw new Error('搜索没有解析到结果（Bing 可能限流或页面结构变化）；稍后重试，或直接用 web_fetch 抓已知网址')
      }
      return results.map((item, index) => `${String(index + 1)}. ${item.title}\n   ${item.url}`).join('\n')
    },
  },
}
