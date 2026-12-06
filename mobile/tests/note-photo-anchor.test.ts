import assert from 'node:assert/strict';
import test from 'node:test';
import { photoAnchor, resolvePhotoAnchor } from '../src/notePhotoAnchor';

test('an inline photo follows the paragraph selected on insert', () => {
  const anchor = photoAnchor(['Title', 'Body', 'Next part'], 1);
  assert.equal(resolvePhotoAnchor(['Title', 'Body', 'Next part'], anchor), 1);
  assert.equal(resolvePhotoAnchor(['New title', 'Intro', 'Body', 'Next part'], anchor), 2);
});
test('paragraph suffix preserves placement after a split', () => {
  const ending = 'x'.repeat(160);
  const anchor = photoAnchor(['Long prefix ' + ending], 0);
  assert.equal(anchor.context.length, 160);
  assert.equal(resolvePhotoAnchor(['Long prefix', ending], anchor), 1);
});
test('duplicates choose the closest paragraph and old uploads stay at the end', () => {
  assert.equal(resolvePhotoAnchor(['Title', 'Same', 'End', 'Same'], { paragraph:3,context:'Same' }), 3);
  assert.equal(resolvePhotoAnchor(['Only paragraph'], { paragraph:3,context:'Deleted' }), 0);
  assert.equal(resolvePhotoAnchor(['Only paragraph'], null), -1);
});
