import { Directory, File, Paths } from 'expo-file-system';
import { isOriginalPhotoType, originalPhotoExtension, type OriginalPhotoType } from './originalPhotoType';
import type { PhotoAlignment } from './photoPlacement';

function safePart(value: string) {
  if (!/^[a-z0-9_-]{1,128}$/i.test(value)) throw new Error('Invalid local image identifier');
  return value;
}
function directory(noteId: string) {
  return new Directory(Paths.document, 'bestpad-guest-photos', 'note-' + safePart(noteId));
}
function photoFile(noteId: string, photoId: string) {
  return new File(directory(noteId), safePart(photoId) + '.json');
}
function imageFile(noteId: string, photoId: string, type: OriginalPhotoType) {
  return new File(directory(noteId), safePart(photoId) + originalPhotoExtension(type));
}
function previewFile(noteId: string, photoId: string, type: OriginalPhotoType) {
  return new File(directory(noteId), safePart(photoId) + (type === 'image/png' ? '.preview-v1.png' : '.preview-v1.jpg'));
}
function listFiles(noteId: string) {
  const dir = directory(noteId);
  return dir.exists ? dir.list().filter((item): item is File => item instanceof File && /^[a-z0-9_-]+\.json$/i.test(item.name)) : [];
}
export const guestPhotos = {
  has(noteId: string) { return listFiles(noteId).length > 0; },
  async list(noteId: string): Promise<unknown[]> {
    const files = listFiles(noteId).sort((a, b) => (a.creationTime || 0) - (b.creationTime || 0));
    return Promise.all(files.map(async file => {
      const row = JSON.parse(await file.text());
      const scaleFile = new File(directory(noteId), file.name.replace(/\.json$/, '.scale'));
      const scale = scaleFile.exists ? Number(await scaleFile.text()) : 0;
      const placementFile = new File(directory(noteId), file.name.replace(/\.json$/, '.placement'));
      let placement = {};
      if (placementFile.exists) {
        try {
          const candidate = JSON.parse(await placementFile.text());
          const { alignment, anchor_paragraph, anchor_context } = candidate;
          if ((alignment === 'left' || alignment === 'right' || alignment === 'center') &&
              Number.isInteger(anchor_paragraph) && anchor_paragraph >= 0 && anchor_paragraph <= 300000 &&
              typeof anchor_context === 'string' && anchor_context.length <= 160) placement = { alignment, anchor_paragraph, anchor_context };
        } catch { /* Keep the original anchor if placement was interrupted. */ }
      }
      const value = { ...row, ...(Number.isInteger(scale) && scale >= 25 && scale <= 100 ? { scale } : {}), ...placement };
      if (!row.localFile) return value; // Older local photos are still stored as base64.
      if (!isOriginalPhotoType(row.media_type)) throw new Error('Unknown local photo format');
      const original = imageFile(noteId, file.name.slice(0, -5), row.media_type);
      if (!original.exists) throw new Error('Local photo file is missing');
      const preview = previewFile(noteId, file.name.slice(0, -5), row.media_type);
      return { ...value, uri: original.uri, previewUri: preview.exists ? preview.uri : undefined };
    }));
  },
  save<T extends { id: string; media_type: OriginalPhotoType }>(noteId: string, row: T, sourceUri: string) {
    const dir = directory(noteId);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const staged = new File(dir, safePart(row.id) + '.tmp');
    const original = imageFile(noteId, row.id, row.media_type);
    try {
      new File(sourceUri).copy(original);
      staged.writeSync(JSON.stringify({ ...row, localFile: true }));
      staged.move(photoFile(noteId, row.id));
      return original.uri;
    } catch (error) {
      if (staged.exists) staged.delete();
      if (original.exists) original.delete();
      throw error;
    }
  },
  savePreview(noteId: string, photoId: string, type: OriginalPhotoType, sourceUri: string) {
    if (!photoFile(noteId, photoId).exists) return undefined;
    const original = imageFile(noteId, photoId, type);
    if (!original.exists) return undefined;
    const preview = previewFile(noteId, photoId, type);
    if (!preview.exists) new File(sourceUri).move(preview);
    return preview.uri;
  },
  setScale(noteId: string, photoId: string, scale: number) {
    if (!Number.isInteger(scale) || scale < 25 || scale > 100 || !photoFile(noteId, photoId).exists)
      throw new Error('Invalid local photo scale');
    new File(directory(noteId), safePart(photoId) + '.scale').writeSync(String(scale));
  },
  setPlacement(noteId: string, photoId: string, placement: { alignment: PhotoAlignment; anchor_paragraph: number; anchor_context: string }) {
    if (!photoFile(noteId, photoId).exists) throw new Error('Local photo is missing');
    new File(directory(noteId), safePart(photoId) + '.placement').writeSync(JSON.stringify(placement));
  },
  removePhoto(noteId: string, photoId: string) {
    const placement = new File(directory(noteId), safePart(photoId) + '.placement');
    if (placement.exists) placement.delete();
    const file = photoFile(noteId, photoId);
    const scale = new File(directory(noteId), safePart(photoId) + '.scale');
    if (scale.exists) scale.delete();
    if (file.exists) file.delete();
    for (const type of ['image/png', 'image/jpeg'] as const) {
      const preview = previewFile(noteId, photoId, type);
      if (preview.exists) preview.delete();
    }
    for (const type of ['image/jpeg', 'image/png', 'image/heic', 'image/heif'] as const) {
      const original = imageFile(noteId, photoId, type);
      if (original.exists) original.delete();
    }
  },
  removeNote(noteId: string) {
    const dir = directory(noteId);
    if (dir.exists) dir.delete();
  },
};
