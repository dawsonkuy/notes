import { Directory, File, Paths } from 'expo-file-system';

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
      return Number.isInteger(scale) && scale >= 25 && scale <= 100 ? { ...row, scale } : row;
    }));
  },
  save<T extends { id: string }>(noteId: string, row: T) {
    const dir = directory(noteId);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const staged = new File(dir, safePart(row.id) + '.tmp');
    try {
      staged.writeSync(JSON.stringify(row));
      staged.move(photoFile(noteId, row.id));
    } catch (error) {
      if (staged.exists) staged.delete();
      throw error;
    }
  },
  setScale(noteId: string, photoId: string, scale: number) {
    if (!Number.isInteger(scale) || scale < 25 || scale > 100 || !photoFile(noteId, photoId).exists)
      throw new Error('Invalid local photo scale');
    new File(directory(noteId), safePart(photoId) + '.scale').writeSync(String(scale));
  },
  removePhoto(noteId: string, photoId: string) {
    const file = photoFile(noteId, photoId);
    const scale = new File(directory(noteId), safePart(photoId) + '.scale');
    if (scale.exists) scale.delete();
    if (file.exists) file.delete();
  },
  removeNote(noteId: string) {
    const dir = directory(noteId);
    if (dir.exists) dir.delete();
  },
};
