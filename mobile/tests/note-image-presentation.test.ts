import test from 'node:test';
import assert from 'node:assert/strict';
import { fitNoteImage } from '../src/noteImagePresentation';

test('portrait photos fit the 420pt cap and 50% halves both axes', () => {
  assert.deepEqual(fitNoteImage(300, .5, 100), {width:210,height:420});
  assert.deepEqual(fitNoteImage(300, .5, 50), {width:105,height:210});
});
test('landscape photos fit the note width at 100% and scale proportionally', () => {
  assert.deepEqual(fitNoteImage(300, 2, 100), {width:300,height:150});
  assert.deepEqual(fitNoteImage(300, 2, 50), {width:150,height:75});
});
