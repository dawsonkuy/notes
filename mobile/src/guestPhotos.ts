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
    return Promise.all(files.map(async file => JSON.parse(await file.text())));
  },
  save<T extends { id: string }>(noteId: string, row: T) {
    const dir = directory(noteId);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    photoFile(noteId, row.id).writeSync(JSON.stringify(row));
  },
  removePhoto(noteId: string, photoId: string) {
    const file = photoFile(noteId, photoId);
    if (file.exists) file.delete();
  },
  removeNote(noteId: string) {
    const dir = directory(noteId);
    if (dir.exists) dir.delete();
  },
};
