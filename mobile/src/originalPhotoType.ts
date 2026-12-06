const extensions = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/heif': '.heif',
} as const;
export type OriginalPhotoType = keyof typeof extensions;
export function isOriginalPhotoType(value: unknown): value is OriginalPhotoType {
  return typeof value === 'string' && Object.hasOwn(extensions, value);
}
export function originalPhotoExtension(type: OriginalPhotoType) { return extensions[type]; }

export function originalPhotoType(uri: string, filename?: string | null, mime?: string | null): OriginalPhotoType | null {
  // The picker URI points to the actual delivered file, so its extension takes precedence.
  for (const candidate of [uri, filename]) {
    const ext = candidate?.split(/[?#]/, 1)[0].match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
    if (ext === 'jpeg' || ext === 'jpg') return 'image/jpeg';
    if (ext && isOriginalPhotoType('image/' + ext)) return ('image/' + ext) as OriginalPhotoType;
  }
  const normalized = mime?.toLowerCase();
  if (normalized === 'image/jpg') return 'image/jpeg';
  return isOriginalPhotoType(normalized) ? normalized : null;
}
