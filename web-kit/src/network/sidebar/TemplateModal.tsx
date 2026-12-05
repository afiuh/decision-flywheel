import CodeMirror from "@uiw/react-codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { useContent } from "../content/useContent.ts";

export function TemplateModal({ workspace, onClose }: { workspace: string; onClose: () => void }) {
  const { markdown: md, setMarkdown, dirty, loading, error, save } = useContent("节点模板", workspace);
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal template-modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <span>节点模板</span>
          <button onClick={onClose}>×</button>
        </header>
        <div className="template-body">
          {loading && <p className="empty">加载中…</p>}
          {error && <p className="empty">{error}</p>}
          {!loading && !error && (
            <CodeMirror
              value={md}
              height="55vh"
              extensions={[markdown()]}
              onChange={setMarkdown}
            />
          )}
        </div>
        <footer>
          <span className="hint">改完后，下一次新增节点生效（已存在的节点不变）</span>
          <button className="primary" disabled={!dirty} onClick={save}>
            {dirty ? "保存" : "已保存"}
          </button>
        </footer>
      </div>
    </div>
  );
}
