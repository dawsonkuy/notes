import assert from 'node:assert/strict';
import test from 'node:test';
import { fitNoteImage, imageRatio, notePreviewResize } from '../src/noteImagePresentation';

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
