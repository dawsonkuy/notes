import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sandbox = { window: {} };
vm.runInNewContext(readFileSync(new URL('../workspace-backup.js', import.meta.url), 'utf8'), sandbox);
const { parse, merge } = sandbox.window.BestpadBackup;
const note = (id, text, props = {}) => ({ id, text, filename: 'Untitled', ...props });
const current = { tabs: [note('existing', 'Keep this')], folders: [], activeId: 'existing' };
const raw = {
  tabs: [note('existing', 'Do not overwrite'), note('recovered', 'Hello', {
    folderId: 'child', pinned: true, content: [{ insert: 'Hello', attributes: { bold: true } }, { insert: '\n' }],
  }), note('trashed', 'In Trash', { deletedAt: '2026-11-25T12:00:00Z' })],
  folders: [{ id: 'parent', name: 'Parent' }, { id: 'child', name: 'Child', parentId: 'parent' }],
  activeId: 'recovered', revision: 99, dirty: true,
};

test('recovered browser and versioned mobile backups share an append-only import', () => {
  for (const file of [raw, { app: 'Bestpad', source: 'cloud', ...raw }, { format: 'bestpad-workspace-backup', version: 1, workspace: raw }]) {
    const result = merge(current, parse(JSON.stringify(file)));
    assert.equal(result.added, 2);
    assert.equal(result.skipped, 1);
    assert.equal(result.foldersAdded, 2);
    const w = result.workspace;
    assert.equal(w.tabs[0], current.tabs[0]);
    assert.equal(w.activeId, 'existing');
    assert.equal(w.tabs[1].folderId, 'child');
    assert.equal(w.tabs[1].content[0].attributes.bold, true);
    assert.ok(w.tabs[2].deletedAt);
    assert.equal(w.folders[1].parentId, 'parent');
    assert.equal(w.revision, undefined);
    assert.equal(merge(w, parse(JSON.stringify(file))).workspace, w);
  }
});

test('bad backups, duplicate IDs, and folder cycles reject without changes', () => {
  for (const invalid of ['!', '{}', JSON.stringify({ ...raw, tabs: [raw.tabs[0], raw.tabs[0]] }), JSON.stringify({ ...raw, format: 'bestpad-workspace-backup', version: 2 })]) {
    assert.throws(() => parse(invalid));
  }
  const loop = parse(JSON.stringify({ ...raw, folders: [{ id: 'parent', name: 'Parent', parentId: 'child' }, raw.folders[1]] }));
  assert.throws(() => merge(current, loop), /folder loop/);
  assert.equal(current.tabs.length, 1);
});

test('empty starter is replaced, but a trash-only backup keeps it', () => {
  const guest = { tabs: [note('starter', '')], folders: [], activeId: 'starter' };
  const newWorkspace = merge(guest, parse(JSON.stringify(raw)), 'starter').workspace;
  assert.equal(newWorkspace.activeId, 'recovered');
  assert.ok(!newWorkspace.tabs.some(n => n.id === 'starter'));
  const trash = parse(JSON.stringify({ tabs: [raw.tabs[2]] }));
  assert.equal(merge(guest, trash, 'starter').workspace.tabs[0], guest.tabs[0]);
});

test('protected notes retain their IDs and orphaned folder references are safely detached', () => {
  const file = { tabs: [note('locked', '', { folderId: 'missing', sealed: { ciphertext: 'test only' } })] };
  const w = merge(current, parse(JSON.stringify(file))).workspace;
  assert.equal(w.tabs[1].id, 'locked');
  assert.equal(w.tabs[1].sealed.ciphertext, 'test only');
  assert.equal(w.tabs[1].folderId, null);
});

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const importHandler = app.slice(app.indexOf('let backupImportBusy'), app.indexOf('async function flushCloud()'));
function harness() {
  const context = vm.createContext({ window: sandbox.window, fixture: JSON.stringify(raw) });
  vm.runInContext(`
    let accountGeneration = 0, cloudUser = null, cloudReady = false, cloudConflict = false,
      storageKey = 'notepad:tabs', cloudRevision = null, cloudDirty = false, localRecoveryAvailable = true;
    let activeId = 'existing', persisted, queued = 0, denyStorage = false;
    let workspace = { tabs: [{ id: activeId, text: 'Keep this', filename: 'Untitled' }], folders: [], activeId };
    const workspaceValue = () => workspace;
    const starterNoteId = () => null;
    const expandedFolders = new Set();
    const queueCloudSave = () => { queued++; };
    const useWorkspace = value => { workspace = value; };
    const localStorage = { setItem: (_key, value) => { if (denyStorage) throw Error('quota'); persisted = JSON.parse(value); } };
    const els = { 'import-backup': {}, 'backup-file': { click() {}, addEventListener(_, fn) { this.handle = fn; } }, 'backup-status': {}, 'save-status': {} };
    const $ = id => els[id];
    ${importHandler}
    globalThis.choose = () => $('import-backup').onclick();
    globalThis.upload = async () => {
      await $('backup-file').handle({currentTarget: {files: [{size: fixture.length, text: async () => fixture}]}});
      return { message: $('backup-status').textContent, count: workspace.tabs.length, dirty: cloudDirty, persisted, queued };
    };
  `, context);
  return context;
}
test('file input persists the merged result and refuses cross-account and quota-unsafe imports', async () => {
  const success = harness(); success.choose();
  const result = await success.upload();
  assert.match(result.message, /Imported 2 notes and 2 folders/);
  assert.equal(result.persisted.tabs[0].text, 'Keep this');
  assert.equal(result.count, 3);
  assert.equal(result.queued, 1);
  assert.match((await success.upload()).message, /Nothing new/);
  for (const scenario of [
    ['accountGeneration += 1', /account changed/],
    ['denyStorage = true', /Nothing was imported/],
    ["cloudUser = 'account'; cloudConflict = true", /resolve the cloud conflict/],
  ]) {
    const blocked = harness(); blocked.choose(); vm.runInContext(scenario[0], blocked);
    const result = await blocked.upload();
    assert.match(result.message, scenario[1]);
    assert.equal(result.count, 1);
    assert.equal(result.persisted, undefined);
    assert.equal(result.queued, 0);
  }
});
