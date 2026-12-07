import assert from 'node:assert/strict';
import test from 'node:test';
import { fitNoteImage, imageRatio, notePreviewResize } from '../src/noteImagePresentation';

import { storedPhotoSize } from '../src/storedPhotoSize';

test('iPhone photo previews only downsample large sources and preserve both orientations', () => {
  assert.deepEqual(notePreviewResize(4000, 3000), { width: 1200, height: null });
  assert.deepEqual(notePreviewResize(3000, 4000), { width: null, height: 1200 });
  assert.equal(notePreviewResize(1200, 900), null);
  assert.equal(notePreviewResize(0, 4000), null);
  assert.equal(notePreviewResize(Infinity, 4000), null);
});

test('stored aspect ratio reserves identical geometry for an original and its preview', () => {
  for (const scale of [25, 75, 100]) {
    assert.deepEqual(fitNoteImage(300, imageRatio(4000, 3000)!, scale), fitNoteImage(300, imageRatio(1200, 900)!, scale));
    assert.deepEqual(fitNoteImage(300, imageRatio(3000, 4000)!, scale), fitNoteImage(300, imageRatio(900, 1200)!, scale));
  }
  assert.equal(imageRatio(undefined, 0), undefined);
});

test('synced PNG and JPEG reserve dimensions directly from stored bytes', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000fa000000bb80802000000832af1e8', 'hex');
  const jpeg = Buffer.from('ffd8ffc0000b080bb80fa001011100ffda000200', 'hex');
  assert.deepEqual(storedPhotoSize(png.toString('base64'), 'image/png'), { width: 4000, height: 3000 });
  assert.deepEqual(storedPhotoSize(jpeg.toString('base64'), 'image/jpeg'), { width: 4000, height: 3000 });
  const rotated = Buffer.from('ffd8ffe1002245786966000049492a0008000000010012010300010000000600000000000000ffc0000b080bb80fa001011100ffda000200', 'hex');
  assert.deepEqual(storedPhotoSize(rotated.toString('base64'), 'image/jpeg'), { width: 3000, height: 4000 });
  assert.equal(storedPhotoSize(jpeg.subarray(0, 10).toString('base64'), 'image/jpeg'), undefined);
  assert.equal(storedPhotoSize('', 'image/png'), undefined);
});

test('native editor displays originals inline and only exposes controls after selection', async () => {
  const { readFile } = await import('node:fs/promises');
  const component = await readFile(new URL('../src/components/NoteImages.tsx', import.meta.url), 'utf8');
  assert.match(component, /<Image source=\{source\} resizeMode="contain"/);
  assert.doesNotMatch(component, /ImageManipulator|previewSource|View original/);
  assert.match(component, /selected && !isMoving && PHOTO_CORNERS\.map/);
  assert.match(component, /selected && !isMoving && <View[\s\S]*?<IconButton name="trash-outline"/);
  assert.match(component, /id === row\.id \? null : row\.id/);
  assert.match(component, /read_note_image_file/);
  assert.match(component, /add_original_inline_note_image/);
});
