import assert from 'node:assert/strict';
import test from 'node:test';
import { originalPhotoType, originalPhotoExtension } from '../src/originalPhotoType';

test('original imports retain HEIC, HEIF, JPEG and PNG encodings', () => {
  assert.equal(originalPhotoType('file:///picker/IMG.HEIC', 'IMG.JPG', 'image/jpeg'), 'image/heic');
  assert.equal(originalPhotoType('file:///picker/photo.heif?item=31'), 'image/heif');
  assert.equal(originalPhotoType('file:///picker/photo.tmp', 'image.png'), 'image/png');
  assert.equal(originalPhotoType('file:///picker/photo.jpeg'), 'image/jpeg');
  assert.equal(originalPhotoType('file:///picker/photo', null, 'IMAGE/PNG'), 'image/png');
  assert.equal(originalPhotoExtension('image/heic'), '.heic');
  assert.equal(originalPhotoType('file:///picker/unsafe.svg'), null);
});
