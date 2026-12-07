export type PhotoAlignment = 'left' | 'center' | 'right';
export function photoAlignment(value: unknown): PhotoAlignment {
  return value === 'left' || value === 'right' ? value : 'center';
}
export function photoDropAlignment(x: number, width: number): PhotoAlignment {
  if (!Number.isFinite(x) || !(width > 0)) return 'center';
  if (x < width * .36) return 'left';
  if (x > width * .64) return 'right';
  return 'center';
}
export function dropParagraph<T extends { id: string; y: number; height: number }>(targets: readonly T[], y: number): T | undefined {
  if (!Number.isFinite(y)) return undefined;
  let nearest: T | undefined, distance = Infinity;
  for (const row of targets) {
    const gap = Math.max(row.y - y, y - row.y - row.height, 0);
    if (gap < distance) { nearest = row; distance = gap; }
  }
  return nearest;
}
export function paragraphBelowPhoto<T extends { id: string; divider?: boolean }>(blocks: readonly T[], anchorId?: string) {
  const i = blocks.findIndex(block => block.id === anchorId);
  return i < 0 ? undefined : blocks.slice(i + 1).find(block => !block.divider);
}
