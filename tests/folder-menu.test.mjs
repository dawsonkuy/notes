import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
function sourceBetween(start, end) {
  const from = app.indexOf(start), to = app.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from);
  return app.slice(from, to);
}
const createNote = sourceBetween('function addTab(', "\n$('add-tab').onclick");
const folderMenu = sourceBetween('function openFolderMenu(', '\nfunction isLocked');

function createFromFolderMenu({ withStarter = false, stale = false } = {}) {
  const context = { withStarter, stale };
  vm.runInNewContext(`
    let tabs = [{ id: 'first', text: withStarter ? '' : 'A note' }];
    let activeId = 'first', currentFolder = 'another', focused = '', collapsed = false;
    let folders = [{ id: 'target', parentId: 'another' }, { id: 'another' }];
    const expandedFolders = new Set(['another']);
    const tabMenu = { children: [], style: {}, offsetWidth: 196, offsetHeight: 188,
      replaceChildren() { this.children = []; }, append(button) { this.children.push(button); },
      get firstElementChild() { return this.children[0]; } };
    let saved = 0;
    const innerWidth = 600, innerHeight = 800;
    const document = { createElement() { return { setAttribute() {}, focus() { focused = 'menu'; } }; } };
    const $ = id => id === 'editor' ? { disabled: false, focus() { focused = 'editor'; } } : { disabled: false };
    const richEditor = null;
    const save = () => { saved++; };
    const closeMenus = () => { tabMenu.hidden = true; };
    const showTab = () => {};
    const setNotesDrawer = shown => { collapsed = !shown; };
    const starterNoteId = () => withStarter ? 'first' : null;
    const makeTab = (text, filename) => ({ id: 'new-note', text, filename });
    const switchTab = id => { activeId = id; setNotesDrawer(false); save(); };
    ${createNote}
    ${folderMenu}
    openFolderMenu({ id: 'target', name: 'Nested folder' }, { getBoundingClientRect: () => ({ left: 580, bottom: 790 }) });
    const opened = { focused, ...tabMenu.style };
    if (stale) folders.shift();
    tabMenu.children.find(button => button.textContent === 'Add note to folder').onclick();
    globalThis.result = { opened, tabs, activeId, expanded: [...expandedFolders], focused, collapsed, saved };
  `, context);
  return structuredClone(context.result);
}

test('folder menu creates a focused note inside the clicked nested folder, not another folder', () => {
  const result = createFromFolderMenu();
  assert.equal(result.opened.focused, 'menu');
  assert.equal(result.opened.left, '404px');
  assert.equal(result.opened.top, '612px');
  assert.equal(result.tabs.length, 2);
  assert.equal(result.tabs[1].folderId, 'target');
  assert.equal(result.activeId, 'new-note');
  assert.deepEqual(result.expanded, ['another', 'target']);
  assert.equal(result.focused, 'editor');
  assert.equal(result.collapsed, true);
  assert.ok(result.saved);
});

test('folder menu reuses the initial blank note rather than duplicating it', () => {
  const result = createFromFolderMenu({ withStarter: true });
  assert.equal(result.tabs.length, 1);
  assert.equal(result.tabs[0].folderId, 'target');
  assert.equal(result.activeId, 'first');
  assert.equal(result.focused, 'editor');
});

test('folder menu does not create a note if the clicked folder no longer exists', () => {
  const result = createFromFolderMenu({ stale: true });
  assert.equal(result.tabs.length, 1);
  assert.equal(result.saved, 0);
});
