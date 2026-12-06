import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceStore } from '../src/workspace';
import { starterNoteId } from '../src/model';

function fixture() {
  const cache = new Map<string, string>();
  const attachments = new Set<string>();
  let count = 0, offline = false, writes = 0;
  const storage = { getItem: async (key: string) => cache.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (offline) throw new Error('device storage unavailable');
      cache.set(key, value);
    } };
  const store = new WorkspaceStore(storage, {
    read: async () => null, write: async () => { writes++; return writes; },
  }, () => 'note-' + ++count, undefined, {
    has: id => attachments.has(id), removeNote: id => { attachments.delete(id); },
  });
  return { store, attachments, writes: () => writes, failStorage: () => { offline = true; } };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
test('a guest can attach a photo to a blank note and reopen it as a real local note', async () => {
  const { store, attachments, writes } = fixture();
  try {
    await store.connect(null);
    const id = store.getSnapshot().workspace.activeId;
    assert.equal(starterNoteId(store.getSnapshot().workspace), id);
    assert.equal(await store.prepareGuestPhoto(id), true);
    attachments.add(id);
    assert.equal(starterNoteId(store.getSnapshot().workspace), null);
    await store.connect(null, true);
    assert.equal(store.getSnapshot().workspace.activeId, id);
    assert.equal(await store.prepareGuestPhoto(id), true);
    assert.equal(writes(), 0);
    await store.connect('signed-in');
    assert.equal(await store.prepareGuestPhoto(id), false);
    assert.equal(attachments.has(id), true);
  } finally { store.dispose(); }
});
test('guest photos survive Trash and restore, but are deleted with a permanently deleted note', async () => {
  const { store, attachments } = fixture();
  try {
    await store.connect(null);
    const id = store.add();
    assert.equal(await store.prepareGuestPhoto(id), true);
    attachments.add(id);
    await assert.rejects(store.protect(id, 'password'), /Remove the photos/);
    store.remove(id);
    assert.equal(await store.prepareGuestPhoto(id), false);
    store.restore(id);
    store.deletePermanently(id);
    assert.equal(attachments.has(id), true);
    store.remove(id);
    store.deletePermanently(id);
    await tick();
    assert.equal(attachments.has(id), false);
  } finally { store.dispose(); }
});
test('failed guest note storage cannot orphan a new photo or erase existing ones', async () => {
  const { store, attachments, failStorage } = fixture();
  try {
    await store.connect(null);
    const id = store.add();
    await store.prepareGuestPhoto(id);
    attachments.add(id);
    failStorage();
    const blank = store.add();
    await assert.rejects(store.prepareGuestPhoto(blank), /Could not save/);
    store.remove(id);
    store.deletePermanently(id);
    await tick();
    assert.equal(attachments.has(id), true);
  } finally { store.dispose(); }
});
