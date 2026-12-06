import assert from 'node:assert/strict';
import test from 'node:test';
import { fitNoteImage, photoCornerScale } from '../src/noteImagePresentation';

test('all four corners grow outward, shrink inward and clamp while retaining the original shape', () => {
  for (const x of [-1, 1] as const) for (const y of [-1, 1] as const) {
    const corner = {x, y};
    assert.equal(photoCornerScale(50, 200, 400, corner, x * 10, y * 40), 60);
    assert.equal(photoCornerScale(50, 200, 400, corner, -x * 10, -y * 40), 40);
    assert.equal(photoCornerScale(50, 200, 400, corner, x * 999, y * 999), 100);
    assert.equal(photoCornerScale(50, 200, 400, corner, -x * 999, -y * 999), 25);
    assert.equal(photoCornerScale(75, 200, 400, corner, 0, 0), 75);
  }
  for (const ratio of [0.15, 0.5, 1, 2, 8]) {
    const {width, height} = fitNoteImage(284, ratio, 100);
    assert.equal(width / height, ratio);
    assert.ok(width <= 284 && height <= 420);
  }
});
