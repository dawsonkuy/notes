import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dropParagraph, paragraphBelowPhoto, photoAlignment, photoDropAlignment } from '../src/photoPlacement';

test('photo drops choose a side or break and the closest paragraph', () => {
  assert.equal(photoDropAlignment(10, 300), 'left');
  assert.equal(photoDropAlignment(150, 300), 'center');
  assert.equal(photoDropAlignment(280, 300), 'right');
  assert.equal(photoAlignment(undefined), 'center');
  const rows = [{ id: 'a', y: 20, height: 60 }, { id: 'b', y: 100, height: 40 }];
  assert.equal(dropParagraph(rows, 10)?.id, 'a');
  assert.equal(dropParagraph(rows, 93)?.id, 'b');
  assert.equal(dropParagraph(rows, 120)?.id, 'b');
  assert.equal(dropParagraph(rows, 150)?.id, 'b');
  assert.equal(dropParagraph([], 150), undefined);
});

test('typing beneath a photo focuses the next paragraph or appends one at the end', () => {
  const blocks = [{ id: 'above' }, { id: 'divider', divider: true }, { id: 'below' }];
  assert.equal(paragraphBelowPhoto(blocks, 'above')?.id, 'below');
  assert.equal(paragraphBelowPhoto(blocks, 'below'), undefined);
});

test('native photo flow has text beside or below the photo and Photo is under Add only', async () => {
  const editor = await readFile(new URL('../src/app/editor/[id].tsx', import.meta.url), 'utf8');
  assert.match(editor,/side === 'left' \? sideColumn/);
  assert.match(editor,/side === 'right' \? sideColumn/);
  assert.match(editor,/accessibilityLabel="Type below photo"/);
  assert.match(editor,/addPhotoFromMenu/);
  assert.match(editor,/kind: 'photo', label: 'Photo'/);
  assert.doesNotMatch(editor,/label="Add photo"/);
});
