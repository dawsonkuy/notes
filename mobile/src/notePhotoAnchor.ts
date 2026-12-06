export type PhotoAnchor = { paragraph: number; context: string };
const contextSize = 160;

export function photoAnchor(paragraphs: readonly string[], selected: number): PhotoAnchor {
  const paragraph = Math.max(0, Math.min(paragraphs.length - 1, selected));
  // Use the end of the paragraph because the photo renders directly after it.
  return { paragraph, context: (paragraphs[paragraph] || '').trim().slice(-contextSize) };
}

export function resolvePhotoAnchor(paragraphs: readonly string[], anchor: PhotoAnchor | null): number {
  if (!anchor || !paragraphs.length) return -1; // Keep uploads from older versions below the note.
  const fallback = Math.min(anchor.paragraph, paragraphs.length - 1);
  if (!anchor.context) return fallback;
  let best = -1;
  for (let i = 0; i < paragraphs.length; i++) {
    if (!paragraphs[i].trim().endsWith(anchor.context)) continue;
    if (best < 0 || Math.abs(i - anchor.paragraph) < Math.abs(best - anchor.paragraph)) best = i;
  }
  return best < 0 ? fallback : best;
}
