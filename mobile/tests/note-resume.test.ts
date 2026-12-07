import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNoteResumeStorage, resumeDestination, resumeOffset, resumeTarget } from '../src/noteResume';
import { newNote } from '../src/model';

test('guest only restores guest notes and accounts cannot read each other', async () => {
  const map = new Map<string, string>();
  const storage = createNoteResumeStorage({
    getItem: async key => map.get(key) ?? null,
    setItem: async (key, value) => { map.set(key, value); },
    removeItem: async key => { map.delete(key); },
  });
  await storage.save(null, 'guest-note', 12.5);
  await storage.save('guest', 'private-note', 42);
  assert.deepEqual(await storage.read(null), { id: 'guest-note', y: 13 });
  assert.deepEqual(await storage.read('guest'), { id: 'private-note', y: 42 });
  assert.equal(await storage.read('other'), null);
  await storage.forget('guest');
  assert.equal(await storage.read('guest'), null);
  assert.equal((await storage.read(null))?.id, 'guest-note');
});

test('launch skips removed and protected notes', () => {
  const note = newNote('note');
  const saved = { id: note.id, y: 58 };
  assert.deepEqual(resumeDestination(saved, [note]), saved);
  assert.equal(resumeDestination(saved, [newNote('other')]), null);
  assert.equal(resumeDestination(saved, [{ ...note, deletedAt: '2026-01-01' }]), null);
  assert.equal(resumeDestination(saved, [{ ...note, sealed: {} as NonNullable<typeof note.sealed> }]), null);
});

test('restoration clamps before photo/layout size is available', () => {
  assert.equal(resumeTarget(600, 0, 500), null);
  assert.equal(resumeTarget(600, 800, 500), 300);
  assert.equal(resumeTarget(600, 1500, 500), 600);
  assert.equal(resumeTarget(600, 400, 500), 0);
  assert.equal(resumeOffset(Number.NaN), 0);
  assert.equal(resumeOffset(-20), 0);
});
