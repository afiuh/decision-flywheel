/**
 * 把模型流分出一支：chunk 照常往下游走，同时回调每个 chunk（由 hook 自己抽帧）。
 *
 * 纯转发：不改 chunk、不吞异常、不缓冲——前端拿增量实时显示，
 * 轮子（agent-loop）拿到的流与没有这一层时完全一致。
 */

export async function* teeStream<T>(
  source: AsyncIterable<T>,
  onChunk: (chunk: T) => void,
): AsyncGenerator<T> {
  for await (const chunk of source) {
    onChunk(chunk)
    yield chunk
  }
}
