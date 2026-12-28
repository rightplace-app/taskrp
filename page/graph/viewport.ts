// Where a graph is looked at. Every graph has a place of its own: until 2026-12-27 all pipelines and "All tickets" shared one, so a
// pipeline opened at the place of another one and showed nothing (#1053).
export interface GraphViewport { x: number; y: number; zoom: number }
export interface Box { x: number; y: number; width: number; height: number }

export function viewportKeyOf(resourceId: string | null | undefined, { pipelineId, focusGroup, mode }: { pipelineId?: string; focusGroup?: string | null; mode: string }): string {
  return `rp:taskGraphViewport:${resourceId}:${pipelineId ? `pipeline:${pipelineId}` : `${focusGroup ?? "all"}:${mode}`}`;
}

/** Whether a good part of `box` is on the screen. */
export function isShown(box: Box, { x, y, zoom }: GraphViewport, size: { width: number; height: number }): boolean {
  const left = box.x * zoom + x, top = box.y * zoom + y;
  const width = Math.min(left + box.width * zoom, size.width) - Math.max(left, 0);
  const height = Math.min(top + box.height * zoom, size.height) - Math.max(top, 0);
  return width >= box.width * zoom / 2 && height >= box.height * zoom / 2;
}

/** What a graph looked like, kept on this device for its placeholder: left, top, width, height, and 1 for a group around tickets. */
export type GraphShape = Array<[number, number, number, number, 0 | 1]>;
const SHAPE_MAX = 160;
export const shapeKeyOf = (viewportKey: string) => viewportKey.replace("rp:taskGraphViewport:", "rp:taskGraphShape:");
export function shapeOf(nodes: ReadonlyArray<Box & { kind: string }>): GraphShape {
  return nodes.slice(0, SHAPE_MAX).map((node) => [Math.round(node.x), Math.round(node.y), Math.round(node.width), Math.round(node.height), node.kind === "group" ? 1 : 0]);
}
