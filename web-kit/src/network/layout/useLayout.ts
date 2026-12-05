import { useMemo } from "react";
import type { TreeNode } from "@dr/shared";
import { radialLayout, type LayoutData } from "./radial.ts";

export function useLayout(
  roots: TreeNode[],
  expanded: Set<string>,
  sizes: Map<string, { width: number; height: number }>,
  dragged: Map<string, number>,
  skipSeparate = false,
  layoutData: LayoutData | null = null,
) {
  return useMemo(
    () => radialLayout({ roots, expanded, sizes, dragged, skipSeparate, layoutData }),
    [roots, expanded, sizes, dragged, skipSeparate, layoutData],
  );
}
