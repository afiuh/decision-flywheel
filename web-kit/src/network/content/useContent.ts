import { useCallback, useEffect, useRef, useState } from "react";

const enc = (id: string) => id.split("/").map(encodeURIComponent).join("/");

/**
 * 只读演示：正文来自静态导出 `/network/nodes/<id>.md`；
 * 保存只更新本地状态（不落盘）——写操作以后接出口。
 */
export function useContent(id: string | null, workspace: string) {
  const [markdown, setMarkdown] = useState("");
  const [saved, setSaved] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<string | null>(null);

  useEffect(() => {
    current.current = id;
    if (!id) {
      setMarkdown("");
      setSaved("");
      return;
    }
    setLoading(true);
    setError(null);
    fetch(`/api/node/${enc(id)}?ws=${encodeURIComponent(workspace)}`)
      .then(r => r.json())
      .then((data: { markdown?: string; error?: string }) => {
        if (current.current !== id) return;
        if (data.error !== undefined) throw new Error(data.error);
        const text = data.markdown ?? '';
        setMarkdown(text);
        setSaved(text);
      })
      .catch((e: unknown) => setError(String((e as Error)?.message ?? e)))
      .finally(() => setLoading(false));
  }, [id]);

  const save = useCallback(async () => {
    if (!id) return;
    const res = await fetch(`/api/node/${enc(id)}?ws=${encodeURIComponent(workspace)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ markdown }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (data.error !== undefined) setError(data.error);
    else setSaved(markdown);
  }, [id, workspace, markdown]);

  return { markdown, setMarkdown, dirty: markdown !== saved, loading, error, save };
}
