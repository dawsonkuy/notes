import test from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const js = read('app.js');
const html = read('index.html');
const mobile = read('mobile/src/app/editor/[id].tsx');
const model = read('mobile/src/model.ts');
test('web directly shows headings, inline styles and insertion tools in one toolbar without Add dropdown', () => {
  const toolbar = html.match(/<div id="editor-format-toolbar"[\s\S]*?<\/div>/)?.[0];
  assert.ok(toolbar, 'web editor formatting bar exists');
  assert.doesNotMatch(html, /id="open-add"|id="heading-toolbar"/);
  assert.doesNotMatch(js, /\$\('open-add'\)/);
  for (const kind of ['bold', 'italic', 'underline']) {
    assert.ok(toolbar.includes('data-inline-format="' + kind + '"'), kind + ' visible on toolbar');
  }
  for (const level of [1, 2, 3]) assert.ok(toolbar.includes('data-heading="' + level + '"'), 'heading ' + level + ' visible on toolbar');
  for (const kind of ['bullet-list', 'numbered-list', 'checklist', 'divider', 'date', 'time']) {
    assert.ok(toolbar.includes('data-insert="' + kind + '"'), kind + ' directly on toolbar');
  }
  // Hidden menu remains available only for the optional /add slash shortcut.
  const slashMenu = html.match(/<div id="add-menu"[\s\S]*?<\/div>/)?.[0];
  assert.ok(slashMenu && slashMenu.includes('hidden'), 'legacy slash palette remains hidden unless invoked');
  assert.match(js, /document\.querySelectorAll\('\[data-insert\]'\)/);
  assert.match(js, /listType = kind === 'checklist'/);
  const css = read('style.css');
  assert.match(css, /\.editor-format-toolbar\{[^\n]*overflow-x:auto/);
});
test('mobile Add sheet keeps lists while all headings are in the formatting bar', () => {
  for (const kind of ['bullet-list', 'numbered-list', 'checklist']) {
    assert.ok(mobile.includes("kind: '" + kind + "'"), kind);
  }
  for (const level of [1, 2, 3]) assert.ok(mobile.includes('<ToolbarAction label="H' + level + '"'), 'heading ' + level + ' should be in format bar');
  for (const level of [1, 2, 3]) assert.ok(!mobile.includes("{ kind: 'heading-" + level + "'"), 'heading ' + level + ' should not appear in Add sheet');
  // Bold/Italic should only be available as the persistent B/I buttons.
  const addSheet = mobile.slice(mobile.indexOf('<Modal visible={insertOpen}'));
  assert.doesNotMatch(addSheet, /<Button label="Bold"/);
  assert.doesNotMatch(addSheet, /<Button label="Italic"/);
  for (const label of ['B', 'I', 'U']) assert.ok(mobile.includes('<ToolbarAction label="' + label + '"'), label + ' stays in the toolbar');
  assert.match(mobile, /orderedNumber\(blocks, index\)/);
  assert.match(mobile, /onSubmitEditing=\{\(\) => returnFromParagraph\(block\)\}/);
});
test('both platforms preserve numbered, bullet and checklist styles in existing JSON', () => {
  for (const format of ['checked', 'unchecked', 'bullet', 'ordered']) {
    assert.ok(js.includes("'" + format + "'"), format + ' missing in web');
    assert.ok(model.includes("'" + format + "'"), format + ' missing in mobile');
  }
  assert.match(model, /block\.list === 'checked' \? 'unchecked'/);
});

test('iOS bottom formatting bar and native inline serialization exist', () => {
  for (const label of ['Add', 'H1', 'H2', 'H3', 'B', 'I', 'U']) assert.ok(mobile.includes('<ToolbarAction label="' + label + '"'), label);
  assert.match(mobile, /applyInlineStyle\(/);
  assert.match(mobile, /block\.runs\?\.length/);
  assert.match(mobile, /\.map\(\(run, i\)/);
  assert.match(model, /styledRuns\(/);
  assert.match(js, /formats: \['header', 'list', 'divider', 'bold', 'italic', 'underline'\]/);
});

test('underline is supported on both clients without removing existing inline styles', () => {
  assert.ok(html.includes('data-inline-format="underline"'));
  assert.match(js, /op\.attributes\?\.underline === true/);
  assert.match(model, /op\.attributes\?\.underline === true/);
  assert.ok(mobile.includes("inlineActive('underline')"));
  assert.ok(mobile.includes("toggleInline('underline')"));
});
test('note and folder menus omit manual movement controls; drag still moves items', () => {
  const folderMenu = js.slice(js.indexOf('function openFolderMenu('), js.indexOf('function isLocked()'));
  assert.doesNotMatch(folderMenu, /Move up|Move down|Move to folder/);
  const noteMenu = js.slice(js.indexOf('function openTabMenu('), js.indexOf('function renderTabs('));
  assert.doesNotMatch(noteMenu, /Move up|Move down|Move to folder/);
  const nativeLibrary = read('mobile/src/components/OrganizedLibrary.tsx');
  assert.doesNotMatch(nativeLibrary, /label="Move up"|label="Move down"|label="Move…"/);
  assert.match(nativeLibrary, /onLongPress=\{event => startDrag/);
  assert.match(nativeLibrary, /dragFeedback\(\)/);
  assert.match(read('mobile/src/components/AnimatedLibraryRow.tsx'), /scale: lift/);
});

test('settings show Themes immediately beneath the website card and use standard deletion controls', () => {
  const settings = read('mobile/src/app/(tabs)/settings.tsx');
  const website = settings.indexOf('Use Bestpad on any device');
  const themes = settings.indexOf('<SettingsSection title="Themes">');
  const backups = settings.indexOf('<SettingsSection title="Backups & recovery">');
  assert.ok(website !== -1 && themes > website && backups > themes);
  assert.ok(settings.includes('textAlign: \'center\''));
  assert.match(settings, /<Button label=\{deleting \? 'Deleting account…' : 'Delete account'\} icon="trash-outline" danger/);
  assert.match(settings, /<SettingsSection title="Account deletion">/);
});
test('drag tick fires on distinct crossed items, rather than every pointer movement', () => {
  const library = read('mobile/src/components/OrganizedLibrary.tsx');
  assert.match(library, /crossedItem !== lastPassedItem\.current/);
  assert.match(library, /Math\.abs\(gesture\.moveY - lastPassFeedbackY\.current\) >= 12/);
  assert.match(library, /latest\.current\.tapFeedback\(\)/);
  assert.match(read('mobile/src/context.tsx'), /hapticsEnabled && Platform\.OS !== 'web'/);
  assert.match(js, /crossedItem !== drag\.lastPassedItem/);
  assert.match(js, /navigator\.vibrate\(6\)/);
});

test('starter workspace shows a centered Create note action without creating duplicate notes', () => {
  const nativeLibrary = read('mobile/src/components/OrganizedLibrary.tsx');
  const mobileHome = read('mobile/src/app/(tabs)/index.tsx');
  const styles = read('style.css');
  assert.match(nativeLibrary, /Nothing here yet\./);
  assert.match(nativeLibrary, /label="Create note"/);
  assert.match(nativeLibrary, /starterNoteId\(workspace\)/);
  assert.match(mobileHome, /starterNoteId\(store\.getSnapshot\(\)\.workspace\) \?\? store\.add\(\)/);
  assert.match(js, /function starterNoteId\(\)/);
  assert.match(js, /Nothing here yet\./);
  assert.match(js, /create\.textContent = 'Create note'/);
  assert.match(js, /if \(starter\) \{[\s\S]*?switchTab\(starter\)/);
  assert.match(js, /Boolean\(starterNoteId\(\)\) !== emptyLibraryVisible/);
  assert.match(styles, /\.library-empty-state/);
});
test('buttons retain subtle feedback, but native note and folder rows do not flash', () => {
  const styles = read('style.css');
  const ui = read('mobile/src/components/ui.tsx');
  const library = read('mobile/src/components/OrganizedLibrary.tsx');
  const settings = read('mobile/src/app/(tabs)/settings.tsx');
  const editor = read('mobile/src/app/editor/[id].tsx');
  assert.match(styles, /button:not\(:disabled\):not\(\.library-open\):not\(\.folder-toggle\):active/);
  assert.match(styles, /\.tab:not\(\.is-lifted\):has\(\.library-open:active\)/);
  assert.match(ui, /transform: \[\{ scale: pressed && !disabled \?/);
  const rowTargets = library.match(/<Pressable\b[^\n]+delayLongPress=\{250\}[^\n]+/g) || [];
  assert.equal(rowTargets.length, 2);
  for (const target of rowTargets) {
    assert.match(target, /onPress=\{/);
    assert.match(target, /onLongPress=\{/);
    assert.doesNotMatch(target, /\bpressed\b|\bopacity\b|colors\.selected/);
  }
  assert.match(library, /<AnimatedLibraryRow active=\{dragId === item\.id\}/);
  assert.match(settings, /backgroundColor: pressed \? colors\.selected : colors\.secondary/);
  assert.match(editor, /transform: \[\{ scale: pressed \? \.97 : 1 \}\]/);
});

test('toolbar preview advances on the minute and refreshes after returning to the tab', () => {
  const start = js.indexOf('const timestampPreviews = ');
  const end = js.indexOf('function insertNoteItem(kind)', start);
  assert.ok(start >= 0 && end > start);
  let now = new Date(2026, 11, 6, 23, 59, 59, 900).getTime(), next;
  const labels = ['date', 'time'].map(timestampPreview => ({ dataset: { timestampPreview }, textContent: '' }));
  const listeners = {};
  const document = { hidden: false, querySelectorAll: () => labels, addEventListener: (name, fn) => { listeners[name] = fn; } };
  runInNewContext(js.slice(start, end), { Date: class extends Date { constructor() { super(now); } }, Intl, document,
    window: { addEventListener: (name, fn) => { listeners[name] = fn; } },
    clearTimeout: () => { next = undefined; }, setTimeout: (fn, delay) => { next = { fn, delay }; return 1; },
  });
  const original = labels.map(label => label.textContent);
  assert.ok(original.every(Boolean));
  assert.equal(next.delay, 100);
  now += 100; next.fn();
  assert.notEqual(labels[0].textContent, original[0]);
  assert.notEqual(labels[1].textContent, original[1]);
  assert.equal(next.delay, 60000);
  document.hidden = true; listeners.visibilitychange(); assert.equal(next, undefined);
  const midnight = labels[1].textContent;
  now += 60000; document.hidden = false; listeners.visibilitychange();
  assert.notEqual(labels[1].textContent, midnight);
});
