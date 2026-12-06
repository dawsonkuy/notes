export const MAX_NOTE_IMAGE_HEIGHT = 420;

export function fitNoteImage(availableWidth: number, ratio: number, percent: number) {
  const scale = Math.max(25, Math.min(100, percent)) / 100;
  const width = Math.min(availableWidth, MAX_NOTE_IMAGE_HEIGHT * ratio) * scale;
  return { width, height: width / ratio };
}

/** Project the outward drag onto the photo diagonal; only display scale changes. */
export function photoCornerScale(
  start: number, fullWidth: number, fullHeight: number,
  corner: { x: -1 | 1; y: -1 | 1 }, dx: number, dy: number,
) {
  const lengthSquared = fullWidth * fullWidth + fullHeight * fullHeight;
  const delta = lengthSquared > 0
    ? (2 * corner.x * dx * fullWidth + corner.y * dy * fullHeight) * 100 / lengthSquared
    : 0;
  return Math.round(Math.max(25, Math.min(100, start + delta)));
}
