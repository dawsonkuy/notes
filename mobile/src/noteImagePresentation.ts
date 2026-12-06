export const MAX_NOTE_IMAGE_HEIGHT = 420;

export function fitNoteImage(availableWidth: number, ratio: number, percent: number) {
  const scale = Math.max(25, Math.min(100, percent)) / 100;
  const width = Math.min(availableWidth, MAX_NOTE_IMAGE_HEIGHT * ratio) * scale;
  return { width, height: width / ratio };
}
