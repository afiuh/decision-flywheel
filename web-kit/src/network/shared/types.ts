export interface TreeNode {
  /** 相对工作区根的路径，不含 .md；也是唯一 id */
  id: string;
  title: string;
  /** 相对路径，含 .md */
  path: string;
  status: "done" | "doing" | "todo" | "";
  hasChildren: boolean;
  children: TreeNode[];
}

export interface SearchHit {
  id: string;
  title: string;
  snippet: string;
}

export interface Workspace {
  /** 渲染地址：`>` 分隔的名字链 */
  renderPath: string;
  root: string;
}

/** 导入数据文件里的一条记录：一个决策网络 + 它在侧栏里的位置 */
export interface Project {
  /** 物理地址：决策网络根目录的绝对路径 */
  path: string;
  /** 渲染地址：`>` 分隔的名字链，前几段是组，最后一段是它自己的名字 */
  renderPath: string;
  /** 目录是否还在：读取时现算，不落盘 */
  exists?: boolean;
}
