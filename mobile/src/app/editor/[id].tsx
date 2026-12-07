import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Keyboard, KeyboardAvoidingView, Modal, Platform, ScrollView, Share, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useBestpad } from '../../context';
import { noteFontFamily } from '../../appearance';
import { Pressable } from '../../components/HapticPressable';
import { applyInlineStyle, inlineStyles, inferTextEditRange, sliceInlineRuns, breakParagraph, joinBackward, replaceParagraphText, fromBlocks, isTrashed, noteName, toBlocks, type Block, type InlineRun, type InlineStyle, type Note } from '../../model';
import { Button, Icon, IconButton, SaveStatus, ui } from '../../components/ui';
import { NotePassword } from '../../components/NotePassword';
import { useNoteImages, type NotePhotoRow } from '../../components/NoteImages';
import { photoAnchor, resolvePhotoAnchor } from '../../notePhotoAnchor';
import { dropParagraph, paragraphBelowPhoto, photoAlignment, photoDropAlignment, type PhotoAlignment } from '../../photoPlacement';
import { clearFaceIdKey, faceIdAvailable, faceIdEnabled, saveFaceIdKey } from '../../biometric';
import type { AlertButton } from 'react-native';
import { recordEditorEdit, travelEditorHistory, type EditorHistory, type EditOrigin } from '../../editorHistory';
import { useEditorResume, useRememberProtectedNote } from '../../useNoteResume';
import { resumeOffset } from '../../noteResume';
const insertPreviewFormat = {
  date: new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' }),
  time: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }),
};

type Cursor = { id: string; start: number; end: number };
type InsertKind = 'heading-1' | 'heading-2' | 'heading-3' | 'bullet-list' | 'numbered-list' | 'checklist' | 'time' | 'date';
function orderedNumber(blocks: Block[], index: number) {
  let number = 1;
  for (let i = index - 1; i >= 0 && blocks[i].list === 'ordered'; i--) number++;
  return number;
}
type ToolbarLabel = 'Add' | 'H1' | 'H2' | 'H3' | 'B' | 'I' | 'U';
function ToolbarAction({ label, active, onPress }: { label: ToolbarLabel; active: boolean; onPress: () => void }) {
  const { colors } = useBestpad();
  const accessibilityLabel = label === 'B' ? 'Bold' : label === 'I' ? 'Italic' : label === 'U' ? 'Underline' : label === 'Add' ? 'Add formatting' : label + ' heading';
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected: active }} onPress={onPress}
    style={({ pressed }) => ({ minWidth: 45, minHeight: 44, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: active ? colors.font : colors.border, backgroundColor: pressed || active ? colors.selected : colors.secondary, alignItems: 'center', justifyContent: 'center', opacity: pressed ? .88 : 1, transform: [{ scale: pressed ? .97 : 1 }] })}>
    <Text style={{ color: colors.font, fontSize: 14, fontWeight: label === 'B' || label.startsWith('H') ? '700' : '500', fontStyle: label === 'I' ? 'italic' : 'normal', textDecorationLine: label === 'U' ? 'underline' : 'none' }}>{label}</Text>
  </Pressable>;
}
function NoteEditor({ note, focusOnOpen = false, initialY = 0 }: { note: Note; focusOnOpen?: boolean; initialY?: number }) {
  const { colors, appearance, snapshot, store } = useBestpad(), insets = useSafeAreaInsets();
  const [blocks, setBlocks] = useState(() => toBlocks(note, randomUUID)), [insertOpen, setInsertOpen] = useState(false);
  const [insertPreviewNow, setInsertPreviewNow] = useState(() => new Date());
  useEffect(() => {
    if (!insertOpen) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      const now = new Date();
      setInsertPreviewNow(now);
      timer = setTimeout(refresh, 60000 - now.getTime() % 60000);
    };
    refresh();
    const subscription = AppState.addEventListener('change', refresh);
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [insertOpen]);
  const blocksRef = useRef(blocks); const noteRef = useRef(note);
  const displayed = useRef(JSON.stringify([note.text, note.content]));
  const history = useRef<EditorHistory>({ past: [], future: [] });
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  useLayoutEffect(() => {
    noteRef.current = note;
    const signature = JSON.stringify([note.text, note.content]);
    if (signature !== displayed.current) {
      const next = toBlocks(note, randomUUID);
      blocksRef.current = next; setBlocks(next); displayed.current = signature;
      // Do not allow undo to overwrite newer content received from another device.
      history.current = { past: [], future: [] }; setHistoryCounts({ undo: 0, redo: 0 });
    }
  }, [note]);
  const inputs = useRef<Record<string, React.ComponentRef<typeof TextInput> | null>>({});
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef({ height: 0, offset: 0 });
  const resume = useEditorResume(note.id, initialY, scroll);
  const layouts = useRef<Record<string, { y: number; height: number }>>({});
  const flowBoxes = useRef<Record<string, { y: number; height: number }>>({});
  const textHeights = useRef<Record<string, number>>({});
  function keepCaretVisible() {
    const selection = cursor.current, block = blocksRef.current.find(item => item.id === selection.id), layout = layouts.current[selection.id];
    if (!block || !layout || !inputs.current[selection.id]?.isFocused() || selection.start !== selection.end || !viewport.current.height) return;
    // Keep short paragraphs completely visible. In a long paragraph, never
    // jump to its bottom while the user is editing near the beginning.
    const tall = layout.height > viewport.current.height - 48;
    if (tall && selection.end < block.text.length) return;
    const top = layout.y - 12, bottom = layout.y + layout.height + 24;
    const visibleBottom = viewport.current.offset + viewport.current.height;
    if (bottom > visibleBottom) scroll.current?.scrollTo({ y: Math.max(0, bottom - viewport.current.height), animated: false });
    else if (top < viewport.current.offset) scroll.current?.scrollTo({ y: Math.max(0, top), animated: false });
  }
  const cursor = useRef<Cursor>({ id: blocks[0].id, start: 0, end: 0 });
  // Rendering uses state, while event handlers retain the immediately-current
  // refs for native selection events. This keeps React's render pure.
  const [toolbarCursor, setToolbarCursor] = useState<Cursor>(() => ({ id: blocks[0].id, start: 0, end: 0 }));
  const slash = useRef<Cursor | null>(null), dismissedSlash = useRef<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<Cursor | null>(null);
  const typingStyle = useRef<{ id: string; flags: InlineStyle } | null>(null);
  const expectedCaret = useRef<Cursor | null>(null);
  const [toolbarTypingStyle, setToolbarTypingStyle] = useState<{ id: string; flags: InlineStyle } | null>(null);
  const newPhoto = useRef<string | null>(null);
  const [photoResizeActive, setPhotoResizeActive] = useState(false);
  function lockPhotoScroll(locked: boolean) {
    scroll.current?.setNativeProps({ scrollEnabled: !locked });
    setPhotoResizeActive(locked);
  }
  const photos = useNoteImages(note.id, !note.sealed, lockPhotoScroll, dropPhoto, alignPhoto);
  const [photoBlocks, setPhotoBlocks] = useState<Record<string, string>>({});
  const photoParagraphs = blocks.filter(block => !block.divider);
  const paragraphs = photoParagraphs.map(block => block.text);
  const photosByBlock = new Map<string | undefined, typeof photos.rows>();
  for (const row of photos.rows) {
    const index = resolvePhotoAnchor(paragraphs, typeof row.anchor_paragraph === 'number' && row.anchor_paragraph >= 0
      && typeof row.anchor_context === 'string' ? { paragraph: row.anchor_paragraph, context: row.anchor_context } : null);
    const previous = photoBlocks[row.id];
    const id = photoParagraphs.find(block => block.id === previous)?.id ?? photoParagraphs[index]?.id;
    photosByBlock.set(id, [...(photosByBlock.get(id) || []), row]);
  }
  const queuedPhoto = useRef<(() => void) | null>(null);
  const addPhotoAt = (blockId: string) => {
    const active = blocksRef.current.filter(block => !block.divider);
    const index = active.findIndex(block => block.id === blockId);
    const target = index < 0 ? active.length - 1 : index;
    const targetId = active[target]?.id;
    void photos.add(photoAnchor(active.map(block => block.text), target), id => {
      newPhoto.current = id;
      if (targetId) setPhotoBlocks(current => ({ ...current, [id]: targetId }));
    });
  };
  const runQueuedPhoto = () => {
    const action = queuedPhoto.current;
    queuedPhoto.current = null;
    action?.();
  };
  const addPhotoFromMenu = () => {
    if (queuedPhoto.current || !photos.canAdd || photos.disabled) return;
    const targetId = (slash.current ?? cursor.current).id;
    queuedPhoto.current = () => addPhotoAt(targetId);
    dismissInsert();
    // iOS needs the Add sheet fully dismissed before presenting the photo picker.
    if (Platform.OS !== 'ios') requestAnimationFrame(runQueuedPhoto);
  };
  function recordParagraph(id: string) {
    const flow = flowBoxes.current[id], height = textHeights.current[id];
    if (flow && height != null) layouts.current[id] = { y: flow.y, height };
    keepCaretVisible();
  }
  function placePhoto(row: NotePhotoRow, blockId: string | undefined, alignment: PhotoAlignment) {
    const active = blocksRef.current.filter(block => !block.divider);
    const index = active.findIndex(block => block.id === blockId);
    if (index < 0) return;
    const anchor = photoAnchor(active.map(block => block.text), index);
    void photos.move(row, anchor, alignment).then(saved => {
      if (saved) setPhotoBlocks(current => ({ ...current, [row.id]: blockId! }));
    });
  }
  function alignPhoto(row: NotePhotoRow, alignment: PhotoAlignment) {
    const id = photoParagraphs.find(block => photosByBlock.get(block.id)?.some(item => item.id === row.id))?.id;
    placePhoto(row, id, alignment);
  }
  function dropPhoto(row: NotePhotoRow, x: number, y: number) {
    scroll.current?.measure((_x, _y, width, height, pageX, pageY) => {
      // Keep drops in the editable viewer, not on the formatting toolbar.
      if (x < pageX || x > pageX + width || y < pageY || y > pageY + height) return;
      const targets = blocksRef.current.flatMap(block => {
        const box = flowBoxes.current[block.id];
        return block.divider || !box ? [] : [{ id: block.id, ...box }];
      });
      const target = dropParagraph(targets, y - pageY + viewport.current.offset);
      if (target) placePhoto(row, target.id, photoDropAlignment(x - pageX, width));
    });
  }
  function typeBelowPhoto(blockId?: string) {
    const active = blocksRef.current;
    const next = paragraphBelowPhoto(active, blockId);
    photos.clearSelection();
    if (next) { setPendingFocus({ id: next.id, start: 0, end: 0 }); return; }
    const end = active.at(-1);
    if (end && !end.divider && !end.text && end.id !== blockId) {
      setPendingFocus({ id: end.id, start: 0, end: 0 }); return;
    }
    const blank: Block = { id: randomUUID(), text: '' };
    emit([...active, blank]);
    setPendingFocus({ id: blank.id, start: 0, end: 0 });
  }
  const renderPhoto = (row: NotePhotoRow, blockId?: string) => <View key={row.id} style={{ zIndex: photos.selectedPhoto === row.id ? 10 : 0 }} onLayout={event => {
    if (newPhoto.current !== row.id) return;
    newPhoto.current = null;
    const top = blockId && flowBoxes.current[blockId]?.y;
    if (typeof top === 'number') scroll.current?.scrollTo({ y: Math.max(0, top + event.nativeEvent.layout.y - 16), animated: true });
  }}>{photos.render(row)}</View>;
  const fontFamily = noteFontFamily(appearance.font, Platform.OS === 'ios');
  function emit(next: Block[], origin: EditOrigin = { kind: 'command' }, at = 0) {
    if (next === blocksRef.current) return;
    history.current = recordEditorEdit(history.current, { blocks: blocksRef.current, selection: { ...cursor.current } }, origin, at);
    setHistoryCounts({ undo: history.current.past.length, redo: history.current.future.length });
    blocksRef.current = next; setBlocks(next);
    const updated = fromBlocks(noteRef.current, next);
    displayed.current = JSON.stringify([updated.text, updated.content]); store.updateNote(updated);
  }
  function travel(direction: 'undo' | 'redo') {
    const result = travelEditorHistory(history.current, { blocks: blocksRef.current, selection: { ...cursor.current } }, direction);
    if (!result) return;
    history.current = result.history;
    setHistoryCounts({ undo: history.current.past.length, redo: history.current.future.length });
    typingStyle.current = null; setToolbarTypingStyle(null);
    expectedCaret.current = null; slash.current = null; setInsertOpen(false);
    const { blocks: restored, selection } = result.checkpoint;
    blocksRef.current = restored; setBlocks(restored);
    const updated = fromBlocks(noteRef.current, restored);
    displayed.current = JSON.stringify([updated.text, updated.content]); store.updateNote(updated);
    const target = restored.find(block => block.id === selection.id && !block.divider) || restored.find(block => !block.divider);
    if (target) {
      const next = { id: target.id, start: Math.min(selection.start, target.text.length), end: Math.min(selection.end, target.text.length) };
      cursor.current = next; setToolbarCursor(next); setPendingFocus(next);
    }
  }
  useEffect(() => {
    if (!pendingFocus) return;
    let frame: number;
    let tries = 0;
    const focus = () => {
      const input = inputs.current[pendingFocus.id];
      if (!input && tries++ < 3) { frame = requestAnimationFrame(focus); return; }
      if (input) {
        input.focus();
        if (Platform.OS === 'web') {
          (input as unknown as { setSelectionRange?: (start: number, end: number) => void }).setSelectionRange?.(pendingFocus.start, pendingFocus.end);
        } else input.setNativeProps({ selection: { start: pendingFocus.start, end: pendingFocus.end } });
        cursor.current = pendingFocus;
        setToolbarCursor(pendingFocus);
      }
      setPendingFocus(current => current === pendingFocus ? null : current);
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus]);
  function checkSlash(selection: Cursor) {
    const block = blocksRef.current.find(item => item.id === selection.id); if (!block || selection.start !== selection.end || !inputs.current[selection.id]?.isFocused()) return;
    const match = /(?:^|\s)(\/(?:add|insert))$/.exec(block.text.slice(0, selection.start));
    if (!match) { if (slash.current) { slash.current = null; setInsertOpen(false); } dismissedSlash.current = null; return; }
    const range = { id: block.id, start: selection.start - match[1].length, end: selection.start };
    if (`${range.id}:${range.start}` !== dismissedSlash.current) { slash.current = range; setInsertOpen(true); }
  }
  function change(block: Block, text: string, at: number) {
    const current = blocksRef.current.find(item => item.id === block.id && !item.divider);
    if (!current || text === current.text) return;
    const selection = cursor.current.id === block.id ? cursor.current : undefined;
    if (selection) {
      const edit = inferTextEditRange(current.text, text.replace(/\r\n?/g, '\n'), selection);
      const position = edit.start + edit.insertedLength;
      // Native typing, Backspace and autocorrect move the selection themselves;
      // don't treat that movement as a deliberate change of formatting mode.
      expectedCaret.current = { id: block.id, start: position, end: position };
    }
    const result = replaceParagraphText(blocksRef.current, block.id, text, randomUUID, selection, typingStyle.current?.id === block.id ? typingStyle.current.flags : undefined);
    if (!result) return;
    emit(result.blocks, { kind: 'typing', id: block.id }, at);
    if (result.focus) { expectedCaret.current = null; history.current.lastTyping = undefined; setPendingFocus(result.focus); }
  }
  function returnFromParagraph(block: Block) {
    const selection = cursor.current.id === block.id ? cursor.current : { id: block.id, start: block.text.length, end: block.text.length };
    const result = breakParagraph(blocksRef.current, block.id, selection, randomUUID);
    if (!result) return;
    if (result.blocks !== blocksRef.current) emit(result.blocks);
    setPendingFocus(result.focus);
  }
  function backspace(block: Block) {
    if (cursor.current.id !== block.id) return;
    const result = joinBackward(blocksRef.current, block.id, cursor.current);
    if (!result) return;
    typingStyle.current = null; setToolbarTypingStyle(null); expectedCaret.current = null;
    emit(result.blocks); setPendingFocus(result.focus);
  }
  function dismissInsert() { if (slash.current) dismissedSlash.current = `${slash.current.id}:${slash.current.start}`; slash.current = null; setInsertOpen(false); }
  function setHeading(level: 1 | 2 | 3) {
    const selection = cursor.current;
    const block = blocksRef.current.find(item => item.id === selection.id && !item.divider);
    if (!block) return;
    const heading = block.heading === level ? undefined : level;
    emit(blocksRef.current.map(item => item.id === block.id ? { ...item, heading, list: undefined } : item));
    setToolbarCursor(selection);
    setPendingFocus(selection);
  }
  function inlineActive(kind: 'bold' | 'italic' | 'underline') {
    const selection = toolbarCursor, block = blocks.find(item => item.id === selection.id && !item.divider);
    if (!block) return false;
    const styles = inlineStyles(block);
    if (selection.start < selection.end) return styles.slice(selection.start, selection.end).every(style => Boolean(style[kind]));
    if (toolbarTypingStyle?.id === block.id) return Boolean(toolbarTypingStyle.flags[kind]);
    return Boolean((styles[Math.max(0, selection.start - 1)] || styles[selection.start])?.[kind]);
  }
  function toggleInline(kind: 'bold' | 'italic' | 'underline') {
    const selection = cursor.current;
    const block = blocksRef.current.find(item => item.id === selection.id && !item.divider);
    if (!block) return;
    if (selection.start !== selection.end) {
      const result = applyInlineStyle(blocksRef.current, block.id, selection, kind);
      if (result) emit(result.blocks);
      typingStyle.current = null;
      setToolbarTypingStyle(null);
    } else {
      history.current.lastTyping = undefined;
      const flags = typingStyle.current?.id === block.id ? typingStyle.current.flags : inlineStyles(block)[Math.max(0, selection.start - 1)] || {};
      typingStyle.current = { id: block.id, flags: { ...flags, [kind]: flags[kind] ? undefined : (true as const) } };
      setToolbarTypingStyle(typingStyle.current);
    }
    setToolbarCursor(selection);
    setPendingFocus(selection);
  }
  function insert(kind: InsertKind) {
    const range = slash.current || cursor.current, list = blocksRef.current; let index = list.findIndex(item => item.id === range.id && !item.divider);
    if (index < 0) index = list.findLastIndex(item => !item.divider);
    if (index < 0) return;
    const block = list[index], start = Math.min(range.start, block.text.length), end = Math.min(range.end, block.text.length), before = block.text.slice(0, start), after = block.text.slice(end);
    dismissInsert();
    if (kind !== 'time' && kind !== 'date') {
      const heading = kind.startsWith('heading-') ? Number(kind.slice(-1)) as 1 | 2 | 3 : undefined;
      const listStyle: Block['list'] = kind === 'bullet-list' ? 'bullet' : kind === 'numbered-list' ? 'ordered' : kind === 'checklist' ? 'unchecked' : undefined;
      // On an empty paragraph, apply formatting in place to avoid extra blank lines.
      if (!block.text && !block.heading && !block.list && !before && !after) {
        emit(list.map(item => item.id === block.id ? { ...item, heading, list: listStyle } : item));
        setPendingFocus({ id: block.id, start: 0, end: 0 });
      } else {
        const inserted: Block = { id: randomUUID(), text: '', heading, list: listStyle };
        const replacement: Block[] = [
          ...(before ? [{ ...block, text: before, runs: sliceInlineRuns(block, 0, start) }] : []),
          inserted,
          { id: randomUUID(), text: after, runs: sliceInlineRuns(block, end, block.text.length), ...(after ? { heading: block.heading, list: block.list } : {}) },
        ];
        emit([...list.slice(0, index), ...replacement, ...list.slice(index + 1)]);
        setPendingFocus({ id: inserted.id, start: 0, end: 0 });
      }
    } else {
      const text = new Intl.DateTimeFormat(undefined, kind === 'time' ? { hour: 'numeric', minute: '2-digit' } : { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
      const result = replaceParagraphText(list, block.id, before + text + after, randomUUID, { start, end }, typingStyle.current?.id === block.id ? typingStyle.current.flags : undefined);
      if (result) emit(result.blocks);
      setPendingFocus({ id: block.id, start: start + text.length, end: start + text.length });
    }
  }
  async function enableFaceId() {
    const secured = store.getSnapshot().workspace.tabs.find(item => item.id === note.id)?.sealed;
    const key = store.getUnlockedKey(note.id);
    if (!secured || !key) { Alert.alert('Unlock note first', 'Use the note password to unlock before enabling Face ID.'); return; }
    try {
      await saveFaceIdKey(snapshot.user, note.id, secured.salt, key);
      const latest = store.getSnapshot().workspace.tabs.find(item => item.id === note.id)?.sealed;
      const stillUnlocked = store.getUnlockedKey(note.id);
      const wasUnlocked = Boolean(stillUnlocked);
      stillUnlocked?.fill(0);
      if (latest?.salt !== secured.salt || store.getSnapshot().user !== snapshot.user || !wasUnlocked) {
        await clearFaceIdKey(snapshot.user, note.id);
        throw new Error('This note was locked or changed. Unlock it and enable Face ID again.');
      }
      Alert.alert('Face ID enabled', 'You can now unlock this note with Face ID on this iPhone. Keep your note password as a fallback.');
    } catch (error) {
      Alert.alert('Could not enable Face ID', error instanceof Error ? error.message : 'Use your note password instead.');
    } finally { key.fill(0); }
  }
  async function unprotectWithCleanup() {
    const user = snapshot.user;
    const original = store.getSnapshot().workspace.tabs.find(item => item.id === note.id);
    if (!original?.sealed || store.visibleNote(note.id)?.sealed) {
      Alert.alert('Unlock note first', 'Unlock this note before removing its password.');
      return;
    }
    try {
      // The old Keychain credential must go even if Face ID was disabled.
      await clearFaceIdKey(user, note.id);
      const current = store.getSnapshot().workspace.tabs.find(item => item.id === note.id);
      if (store.getSnapshot().user !== user || !current?.sealed ||
          current.sealed.salt !== original.sealed.salt || store.visibleNote(note.id)?.sealed) {
        Alert.alert('Note changed', 'Unlock the note and try removing its password again.');
        return;
      }
      store.unprotect(note.id);
    } catch {
      Alert.alert('Could not remove Face ID', 'The note remains encrypted. Try again before removing its password.');
    }
  }
  function confirmRemovePassword() {
    Alert.alert(
      'Remove password protection?',
      'This note will no longer be encrypted. Its contents could be read by anyone who can access your notes on this device or a synced account.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove protection', style: 'destructive', onPress: () => { void unprotectWithCleanup(); } },
      ],
    );
  }
  function shareNoteContents() {
    const stored = store.getSnapshot().workspace.tabs.find(item => item.id === note.id);
    if (!stored) return;
    if (!stored.sealed) {
      const visible = store.visibleNote(note.id);
      if (visible) void Share.share({ title: noteName(visible), message: `${noteName(visible)}\n\n${visible.text}` }).catch(() => undefined);
      return;
    }
    // Never copy the plaintext into a Share payload until consent is given.
    if (store.visibleNote(note.id)?.sealed) {
      Alert.alert('Note locked', 'Unlock this note before sharing it.');
      return;
    }
    Alert.alert('Share protected note?', 'Sharing creates an unencrypted copy of this note. Anyone you share it with may be able to read its contents.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Share unencrypted copy', onPress: () => {
        // The app may have been backgrounded/locked while the warning was open.
        const current = store.getSnapshot().workspace.tabs.find(item => item.id === note.id);
        const visible = store.visibleNote(note.id);
        if (!current?.sealed || !visible || visible.sealed) {
          Alert.alert('Note unavailable', 'Unlock the protected note again before sharing.');
          return;
        }
        void Share.share({ title: noteName(visible), message: `${noteName(visible)}\n\n${visible.text}` }).catch(() => undefined);
      } },
    ]);
  }
  async function securityOptions() {
    const secured = store.getSnapshot().workspace.tabs.find(item => item.id === note.id)?.sealed;
    // New note protection is temporarily unavailable; legacy encrypted notes remain manageable.
    if (!secured) return;
    const actions: AlertButton[] = [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Lock now', onPress: () => store.lock(note.id) },
      { text: 'Remove password', style: 'destructive', onPress: confirmRemovePassword },
    ];
    if (faceIdAvailable()) {
      try {
        const enabled = await faceIdEnabled(snapshot.user, note.id);
        actions.splice(2, 0, enabled
          ? { text: 'Disable Face ID', onPress: () => { void clearFaceIdKey(snapshot.user, note.id).catch(() => Alert.alert('Could not disable Face ID', 'Try again.')); } }
          : { text: 'Enable Face ID', onPress: () => { void enableFaceId(); } });
      } catch { /* Password protection continues to work without biometrics. */ }
    }
    Alert.alert('Protected note', 'Choose an action.', actions);
  }
  const close = () => { void store.flush(); if (router.canGoBack()) router.back(); else router.replace('/'); };
  return <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[ui.container, { backgroundColor: colors.primary }]}><KeyboardAvoidingView style={ui.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={[ui.row, { justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 6 }]}><Pressable accessibilityRole="button" accessibilityLabel="Notes" onPress={close} style={[ui.row, { minHeight: 44 }]}><Icon name="chevron-back" /><Text style={{ color: colors.font, fontSize: 15 }}>Notes</Text></Pressable><View style={ui.row}>{snapshot.workspace.tabs.some(item => item.id === note.id && Boolean(item.sealed)) && <IconButton name="lock-closed-outline" label="Protected note options" onPress={securityOptions} />}<IconButton name="share-outline" label="Share note" onPress={shareNoteContents} /></View></View>
    <ScrollView ref={scroll} scrollEnabled={!photoResizeActive} onLayout={event => { viewport.current.height = event.nativeEvent.layout.height; resume.onViewport(viewport.current.height); keepCaretVisible(); }} onContentSizeChange={resume.onContent} onScrollBeginDrag={event => resume.takeControl(event.nativeEvent.contentOffset.y)} onScroll={event => { viewport.current.offset = event.nativeEvent.contentOffset.y; resume.onScroll(viewport.current.offset); }} scrollEventThrottle={16} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} contentContainerStyle={{ padding: 24, paddingTop: 20, paddingBottom: 24, flexGrow: 1 }}>
      {blocks.map((block, index) => {
        if (block.divider) return <View key={block.id} style={[ui.row, { marginVertical: 10 }]}><View style={{ height: 1, flex: 1, backgroundColor: colors.border }} /><IconButton name="close" label="Remove divider" onPress={() => { const next = blocks.filter(item => item.id !== block.id); emit(next.length ? next : [{ id: randomUUID(), text: '' }]); }} /></View>;
        const attached = photosByBlock.get(block.id) ?? [];
        // A side-aligned photo takes a column next to this paragraph, never
        // an overlay; following paragraphs always return to the full width.
        const sidePhoto = attached.find(row => photoAlignment(row.alignment) !== 'center');
        const side = photoAlignment(sidePhoto?.alignment);
        const selected = attached.some(row => row.id === photos.selectedPhoto);
        const paragraphInput = <View onLayout={event => { textHeights.current[block.id] = event.nativeEvent.layout.height; recordParagraph(block.id); }} style={{ flexDirection: 'row', alignItems: 'flex-start' }}>{(block.list === 'checked' || block.list === 'unchecked') ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: block.list === 'checked' }} accessibilityLabel={block.text || 'Task'} onPress={() => emit(blocks.map(item => item.id === block.id ? { ...item, list: item.list === 'checked' ? 'unchecked' : 'checked' } : item))} style={{ minWidth: 38, minHeight: 40, paddingTop: 4 }}><Icon name={block.list === 'checked' ? 'checkbox-outline' : 'square-outline'} /></Pressable> : (block.list === 'bullet' || block.list === 'ordered') ? <View accessible={false} style={{ width: 38, paddingTop: 2, alignItems: 'flex-start' }}><Text style={{ color: colors.font, fontSize: appearance.size, lineHeight: appearance.size * 1.55 }}>{block.list === 'bullet' ? '•' : `${orderedNumber(blocks, index)}.`}</Text></View> : null}
      <TextInput
        ref={input => { inputs.current[block.id] = input; }}
        accessibilityLabel={block.heading ? `Heading ${block.heading}` : block.list === 'bullet' ? `Bulleted list item ${index + 1}` : block.list === 'ordered' ? `Numbered list item ${orderedNumber(blocks, index)}` : block.list ? `Checklist item ${index + 1}` : `Note paragraph ${index + 1}`}
        multiline autoCorrect spellCheck autoCapitalize="sentences"
        autoFocus={focusOnOpen && index === 0}
        keyboardAppearance={colors.dark ? 'dark' : 'light'}
        selectionColor={colors.font} scrollEnabled={false}
        submitBehavior="submit" returnKeyType="default"
        placeholder={block.heading ? 'Heading' : blocks.length === 1 ? 'Start writing…' : ''}
        placeholderTextColor={colors.muted}
        value={Platform.OS === 'ios' ? undefined : block.text}
        onPressIn={photos.clearSelection}
        onFocus={() => {
          photos.clearSelection();
          resume.takeControl(viewport.current.offset);
          if (cursor.current.id !== block.id) {
            const next = { id: block.id, start: block.text.length, end: block.text.length };
            cursor.current = next; setToolbarCursor(next);
            typingStyle.current = null; setToolbarTypingStyle(null);
          }
        }}
        onChangeText={text => change(block, text, Date.now())}
        onSubmitEditing={() => returnFromParagraph(block)}
        onSelectionChange={event => {
          if (!inputs.current[block.id]?.isFocused()) return;
          const next = { id: block.id, ...event.nativeEvent.selection };
          const previous = cursor.current;
          const changed = next.id !== previous.id || next.start !== previous.start || next.end !== previous.end;
          const expected = expectedCaret.current;
          const matchesTyping = expected?.id === next.id && expected.start === next.start && expected.end === next.end;
          if (matchesTyping) expectedCaret.current = null;
          else if (changed) {
            expectedCaret.current = null;
            history.current.lastTyping = undefined;
            if (typingStyle.current) { typingStyle.current = null; setToolbarTypingStyle(null); }
          }
          cursor.current = next;
          if (changed) setToolbarCursor(next);
          checkSlash(next);
          keepCaretVisible();
        }}
        onKeyPress={event => { if (event.nativeEvent.key === 'Backspace') backspace(block); }}
        style={{
          flex: 1, padding: 0, margin: 0, color: colors.font,
          fontFamily, fontSize: appearance.size * (block.heading === 1 ? 1.6 : block.heading === 2 ? 1.35 : block.heading === 3 ? 1.15 : 1),
          lineHeight: appearance.size * (block.heading === 1 ? 2.1 : block.heading === 2 ? 1.85 : block.heading === 3 ? 1.65 : 1.55),
          minHeight: appearance.size * 1.55, fontWeight: block.heading ? '700' : '400',
          textDecorationLine: block.list === 'checked' ? 'line-through' : 'none', textAlignVertical: 'top',
        }}>
        {Platform.OS === 'ios' ? (
          <Text>
            {(block.runs?.length ? block.runs : ([{ text: block.text }] as InlineRun[])).map((run, i) => (
              <Text key={i} style={{
                fontWeight: run.bold || block.heading ? '700' : '400',
                fontStyle: run.italic ? 'italic' : 'normal',
                textDecorationLine: run.underline
                  ? block.list === 'checked' ? 'underline line-through' : 'underline'
                  : block.list === 'checked' ? 'line-through' : 'none',
              }}>{run.text}</Text>
            ))}
          </Text>
        ) : null}
      </TextInput></View>;
        const sideColumn = sidePhoto && <View style={{ width: '47%', alignSelf: 'flex-start', zIndex: selected ? 10 : 0 }}>{renderPhoto(sidePhoto, block.id)}</View>;
        return <View key={block.id} onLayout={event => {
          flowBoxes.current[block.id] = event.nativeEvent.layout;
          recordParagraph(block.id);
        }} style={{ zIndex: selected ? 20 : 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: sidePhoto ? 6 : 0 }}>
            {side === 'left' ? sideColumn : null}
            <View style={{ flex: 1, minWidth: 0 }}>{paragraphInput}</View>
            {side === 'right' ? sideColumn : null}
          </View>
          {attached.filter(row => row.id !== sidePhoto?.id).map(row => renderPhoto(row, block.id))}
          {attached.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel="Type below photo" haptic={false}
            onPress={() => typeBelowPhoto(block.id)} style={{ minHeight: 32 }} />}
        </View>;
      })}
      {photosByBlock.get(undefined)?.map(row => renderPhoto(row))}
      <Pressable accessibilityRole="button" accessibilityLabel="Continue writing" onPress={() => {
        const last = blocksRef.current.findLast(item => !item.divider);
        if (!last || photosByBlock.get(last.id)?.length || photosByBlock.get(undefined)?.length) { typeBelowPhoto(last?.id); return; }
        setPendingFocus({ id: last.id, start: last.text.length, end: last.text.length });
      }} style={{ minHeight: 100, flexGrow: 1 }} />
    </ScrollView>
    <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
      {photos.notice ? <Text accessibilityRole="alert" style={{ color: colors.font, marginBottom: 6 }}>{photos.notice}</Text> : null}
      <View style={[ui.row, { justifyContent: 'space-between', marginBottom: 6 }]}><SaveStatus status={snapshot.status} /><Text style={{ color: colors.muted, fontSize: 10 }}>{note.text.trim().split(/\s+/).filter(Boolean).length} words</Text></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 2 }}>
        <IconButton label="Undo edit" name="arrow-undo-outline" disabled={!historyCounts.undo} onPress={() => travel('undo')} />
        <IconButton label="Redo edit" name="arrow-redo-outline" disabled={!historyCounts.redo} onPress={() => travel('redo')} />
        <ToolbarAction label="Add" active={false} onPress={() => { setInsertPreviewNow(new Date()); setInsertOpen(true); }} />
        <ToolbarAction label="H1" active={blocks.some(b => b.id === toolbarCursor.id && b.heading === 1)} onPress={() => setHeading(1)} />
        <ToolbarAction label="H2" active={blocks.some(b => b.id === toolbarCursor.id && b.heading === 2)} onPress={() => setHeading(2)} />
        <ToolbarAction label="H3" active={blocks.some(b => b.id === toolbarCursor.id && b.heading === 3)} onPress={() => setHeading(3)} />
        <ToolbarAction label="B" active={inlineActive('bold')} onPress={() => toggleInline('bold')} />
        <ToolbarAction label="I" active={inlineActive('italic')} onPress={() => toggleInline('italic')} />
        <ToolbarAction label="U" active={inlineActive('underline')} onPress={() => toggleInline('underline')} />
        <IconButton label="Dismiss keyboard" name="checkmark" onPress={() => Keyboard.dismiss()} />
      </ScrollView>
    </View>
    <Modal visible={insertOpen} transparent animationType="fade" onRequestClose={dismissInsert} onDismiss={runQueuedPhoto}><Pressable accessibilityRole="button" accessibilityLabel="Close Add menu" onPress={dismissInsert} style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#0006' }}><Pressable accessibilityRole="none" onPress={() => undefined} style={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20), maxHeight: '78%', backgroundColor: colors.secondary, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}><Text style={{ color: colors.muted, marginBottom: 10 }}>Add</Text>
      <ScrollView keyboardShouldPersistTaps="always">{([{ kind: 'photo', label: 'Photo', icon: 'image-outline' }, { kind: 'bullet-list', label: 'Bulleted list', icon: 'list-outline' }, { kind: 'numbered-list', label: 'Numbered list', icon: 'list-outline' }, { kind: 'checklist', label: 'Checklist', icon: 'checkbox-outline' }, { kind: 'time', label: 'Current time', icon: 'time-outline' }, { kind: 'date', label: 'Current date', icon: 'calendar-outline' }] as const).map(item => <Pressable key={item.kind} accessibilityRole="button" accessibilityLabel={item.label} accessibilityValue={item.kind === 'time' || item.kind === 'date' ? { text: insertPreviewFormat[item.kind].format(insertPreviewNow) } : undefined} disabled={item.kind === 'photo' && (!photos.canAdd || photos.disabled)} onPress={() => item.kind === 'photo' ? addPhotoFromMenu() : insert(item.kind)} style={({ pressed }) => [ui.row, { minHeight: 54, borderRadius: 10, backgroundColor: pressed ? colors.selected : 'transparent', opacity: item.kind === 'photo' && (!photos.canAdd || photos.disabled) ? .45 : pressed ? .9 : 1, transform: [{ scale: pressed ? .99 : 1 }] }]}><Icon name={item.icon} /><Text style={{ color: colors.font, fontSize: 16, flex: 1 }}>{item.label}</Text>{item.kind === 'time' || item.kind === 'date' ? <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'], marginRight: 8 }}>{insertPreviewFormat[item.kind].format(insertPreviewNow)}</Text> : null}</Pressable>)}</ScrollView></Pressable></Pressable></Modal>
  </KeyboardAvoidingView></SafeAreaView>;
}
export default function Editor() {
  const { id, focus, resumeY } = useLocalSearchParams<{ id: string; focus?: string; resumeY?: string }>(); const { snapshot, colors } = useBestpad();
  const { store } = useBestpad();
  useRememberProtectedNote(id, snapshot.workspace.tabs.some(item => item.id === id && !!item.sealed && !isTrashed(item)));
  const note = store.visibleNote(id);
  if (snapshot.loading) return <View style={[ui.container, { backgroundColor: colors.primary, justifyContent: 'center' }]}><ActivityIndicator color={colors.font} /></View>;
  if (!note || isTrashed(note)) return <View style={[ui.container, { padding: 24, justifyContent: 'center', backgroundColor: colors.primary }]}><Button label="Back to notes" onPress={() => router.replace('/')} /></View>;
  if (note.sealed) return <NotePassword id={note.id} onCancel={() => { if (store.visibleNote(note.id)?.sealed) router.replace('/'); }} />;
  return <NoteEditor key={`${snapshot.user || 'guest'}:${note.id}`} note={note} focusOnOpen={resumeY === undefined && focus === '1'} initialY={resumeOffset(Number(resumeY))} />;
}
