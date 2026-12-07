import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, AppState, Image, Keyboard, PanResponder, Platform, View } from 'react-native';
import { File } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { guestPhotos } from '../guestPhotos';
import { isOriginalPhotoType, originalPhotoType, type OriginalPhotoType } from '../originalPhotoType';
import * as Picker from 'expo-image-picker';
import { useBestpad } from '../context';
import { supabase } from '../supabase';
import { starterNoteId } from '../model';
import { Pressable } from './HapticPressable';
import { IconButton } from './ui';
import type { PhotoAnchor } from '../notePhotoAnchor';
import { fitNoteImage, imageRatio, photoCornerScale } from '../noteImagePresentation';
import { storedPhotoSize } from '../storedPhotoSize';
import { photoAlignment, type PhotoAlignment } from '../photoPlacement';

type Metadata = { id: string; filename: string; media_type: OriginalPhotoType; scale: number; anchor_paragraph?: number | null; anchor_context?: string | null; alignment?: PhotoAlignment };
export type NotePhotoRow = Metadata & { data: string; uri?: string; width?: number; height?: number };
type Row = NotePhotoRow;
const STORAGE_BYTES = 16 * 1024 * 1024;
const MAX_BASE64 = 4 * Math.ceil(STORAGE_BYTES / 3);
const MAX_INPUT_BYTES = 50 * 1024 * 1024;
const MAX_INPUT_PIXELS = 60000000;

function mediaType(data: string): Row['media_type'] | null {
  return data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('iVBORw0KGgo') ? 'image/png' : null;
}
function prepareLocalOriginal(asset: Picker.ImagePickerAsset) {
  const file = new File(asset.uri);
  const type = originalPhotoType(asset.uri, asset.fileName, asset.mimeType);
  if (!type) throw new Error('Use a JPG, PNG, HEIC or HEIF for an original-quality photo.');
  if (!file.size) throw new Error('Could not read the original photo from Photos.');
  if (file.size > MAX_INPUT_BYTES || asset.width * asset.height > MAX_INPUT_PIXELS)
    throw new Error('This original is too large to add without resizing.');
  return { uri: asset.uri, type };
}
const originalSyncAdvice = 'For synced photos, choose an original JPG or PNG up to 16 MiB. BestPad doesn’t compress it.';
function fromSync(data: unknown): data is string {
  return typeof data === 'string' && data.length >= 32 && data.length <= MAX_BASE64 && data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data);
}
async function prepareOriginalForSync(asset: Picker.ImagePickerAsset) {
  const file = asset.file || new File(asset.uri);
  if (!file.size || file.size > STORAGE_BYTES) throw new Error(originalSyncAdvice);
  const data = asset.file
    ? await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = reject; reader.readAsDataURL(asset.file!);
    })
    : await (file as File).base64();
  const type = mediaType(data);
  if (!type || !fromSync(data)) throw new Error(originalSyncAdvice);
  return { data, type };
}
function validMetadata(value: unknown): value is Metadata {
  const row = value as Metadata | null;
  return Boolean(row && typeof row.id === 'string' && typeof row.filename === 'string' &&
    isOriginalPhotoType(row.media_type) && Number.isInteger(row.scale) && row.scale >= 25 && row.scale <= 100);
}
function validLocal(value: unknown): value is Row {
  const row = value as Row;
  return validMetadata(row) && ((typeof row.uri === 'string' && row.uri.startsWith('file://')) || fromSync(row.data));
}
async function rpc<T>(name: string, args: Record<string, unknown>) {
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const { data, error } = await supabase.rpc(name, args).abortSignal(controller.signal);
    if (error) throw error; return data as T;
  } finally { clearTimeout(timeout); }
}
function friendly(error: unknown) {
  const { message = '', code } = (error || {}) as { message?: string; code?: string };
  if (code === 'PGRST202') return 'Images aren’t available on this server yet.';
  if (/synced, unprotected/.test(message)) return 'Save this note to the cloud first, then try again.';
  if (/four images|up to 40/.test(message)) return message;
  if (/JPG or PNG|100 megapixels/.test(message)) return message;
  return 'Could not sync note images. Check your connection and try again.';
}
const PHOTO_CORNERS = [
  { name: 'top left', x: -1, y: -1 }, { name: 'top right', x: 1, y: -1 },
  { name: 'bottom left', x: -1, y: 1 }, { name: 'bottom right', x: 1, y: 1 },
] as const;
type PhotoCorner = typeof PHOTO_CORNERS[number];
const HANDLE_TARGET = 36;
const PHOTO_INSET = HANDLE_TARGET / 2;
function ResizeHandle({ corner, disabled, scale, start, move, end, cancel, adjust, lockScroll }: {
  corner: PhotoCorner; disabled: boolean; scale: number; start: () => void;
  move: (corner: PhotoCorner, dx: number, dy: number) => void;
  end: (corner: PhotoCorner, dx: number, dy: number) => void; cancel: () => void;
  adjust: (delta: number) => void; lockScroll: (locked: boolean) => void;
}) {
  const origin = useRef<{x: number; y: number} | null>(null);
  return <View onTouchStart={() => { if (!disabled) lockScroll(true); }}
    onTouchEnd={() => lockScroll(false)} onTouchCancel={() => { lockScroll(false); cancel(); }}
    onStartShouldSetResponder={() => !disabled}
    onResponderGrant={event => { origin.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; start(); }}
    onResponderMove={event => {
      const point = origin.current;
      if (point) move(corner, event.nativeEvent.pageX - point.x, event.nativeEvent.pageY - point.y);
    }}
    onResponderRelease={event => {
      const point = origin.current;
      origin.current = null;
      lockScroll(false);
      if (point) end(corner, event.nativeEvent.pageX - point.x, event.nativeEvent.pageY - point.y);
    }}
    onResponderTerminate={() => { origin.current = null; lockScroll(false); cancel(); }}
    onResponderTerminationRequest={() => false} accessible accessibilityRole="adjustable"
    accessibilityLabel={`Resize photo, ${corner.name}`} accessibilityState={{ disabled }}
    accessibilityValue={{ min: 25, max: 100, now: scale }}
    accessibilityActions={[{ name: 'increment', label: 'Make larger' }, { name: 'decrement', label: 'Make smaller' }]}
    onAccessibilityAction={event => {
      if (disabled) return;
      if (event.nativeEvent.actionName === 'increment') adjust(5);
      if (event.nativeEvent.actionName === 'decrement') adjust(-5);
    }}
    style={{ position: 'absolute', zIndex: 1, width: HANDLE_TARGET, height: HANDLE_TARGET,
      ...(corner.x < 0 ? { left: 0 } : { right: 0 }), ...(corner.y < 0 ? { top: 0 } : { bottom: 0 }),
      alignItems: 'center', justifyContent: 'center', opacity: disabled ? .5 : 1 }}>
    <View pointerEvents="none" style={{ width: 11, height: 11, backgroundColor: '#1478f4', borderColor: '#fff', borderWidth: 1, borderRadius: 1 }} />
  </View>;
}
function Figure({ row, selected, onSelect, onScale, onRemove, onMove, onAlign, busy, lockScroll }: {
  row: Row; selected: boolean; onSelect: () => void;
  onScale: (scale: number) => Promise<boolean>; onRemove: () => void;
  onMove: (x: number, y: number) => void;
  onAlign: (alignment: PhotoAlignment) => void;
  busy: boolean; lockScroll: (locked: boolean) => void;
}) {
  const { colors } = useBestpad();
  const dimensions = useMemo(() => row.width && row.height
    ? { width: row.width, height: row.height } : row.uri ? undefined : storedPhotoSize(row.data, row.media_type),
    [row.width, row.height, row.uri, row.data, row.media_type]);
  const [measuredRatio, setMeasuredRatio] = useState<number>();
  const ratio = imageRatio(dimensions?.width, dimensions?.height) ?? measuredRatio ?? 1;
  const [availableWidth, setAvailableWidth] = useState(0);
  const [draftScale, setDraftScale] = useState<number | null>(null);
  const drag = useRef<{ scale: number; width: number; height: number } | null>(null);
  const saving = useRef(false);
  const [translation] = useState(() => new Animated.ValueXY());
  const moving = useRef(false);
  const [isMoving, setIsMoving] = useState(false);
  const gesture = useRef({ selected, busy, lockScroll, onMove });
  useLayoutEffect(() => { gesture.current = { selected, busy, lockScroll, onMove }; }, [selected, busy, lockScroll, onMove]);
  // PanResponder.create registers callbacks; these refs are only read on touch events.
  // eslint-disable-next-line react-hooks/refs
  const [moveResponder] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_event, state) =>
      gesture.current.selected && !gesture.current.busy && (Math.abs(state.dx) > 6 || Math.abs(state.dy) > 6),
    onPanResponderGrant: () => {
      moving.current = true;
      setIsMoving(true);
      gesture.current.lockScroll(true);
    },
    onPanResponderMove: (_event, state) => translation.setValue({ x: state.dx, y: state.dy }),
    onPanResponderRelease: (event, state) => {
      moving.current = false;
      setIsMoving(false);
      translation.setValue({ x: 0, y: 0 });
      gesture.current.lockScroll(false);
      gesture.current.onMove(event.nativeEvent.pageX ?? state.moveX, event.nativeEvent.pageY ?? state.moveY);
    },
    onPanResponderTerminate: () => {
      moving.current = false;
      setIsMoving(false);
      translation.setValue({ x: 0, y: 0 });
      gesture.current.lockScroll(false);
    },
    onPanResponderTerminationRequest: () => false,
  }));
  // Keep the original as the inline image source. Size changes affect layout only.
  const source = useMemo(() => ({ uri: row.uri || `data:${row.media_type};base64,${row.data}` }), [row.uri, row.data, row.media_type]);
  const scale = draftScale ?? row.scale;
  const photoWidth = Math.max(1, availableWidth - PHOTO_INSET * 2);
  const full = fitNoteImage(photoWidth, ratio, 100);
  const display = fitNoteImage(photoWidth, ratio, scale);
  function measure(width: number, height: number) {
    if (!dimensions) setMeasuredRatio(value => value ?? imageRatio(width, height));
  }
  function finish(next: number) {
    if (saving.current || busy || next === row.scale) { setDraftScale(null); return; }
    saving.current = true;
    setDraftScale(next);
    void onScale(next).finally(() => { saving.current = false; setDraftScale(null); });
  }
  function start() { if (!saving.current && !busy) drag.current = { scale: row.scale, ...full }; }
  function move(corner: PhotoCorner, dx: number, dy: number) {
    const from = drag.current;
    if (from) setDraftScale(photoCornerScale(from.scale, from.width, from.height, corner, dx, dy));
  }
  function end(corner: PhotoCorner, dx: number, dy: number) {
    const from = drag.current;
    drag.current = null;
    if (from) finish(photoCornerScale(from.scale, from.width, from.height, corner, dx, dy));
  }
  return <View onLayout={event => setAvailableWidth(event.nativeEvent.layout.width)} style={{ marginTop: 6 }}>
    <View style={{ width: display.width + PHOTO_INSET * 2, height: display.height + PHOTO_INSET * 2,
      alignSelf: 'center', padding: PHOTO_INSET }}>
      <Animated.View {...moveResponder.panHandlers}
        onTouchStart={() => { if (selected && !busy) lockScroll(true); }}
        onTouchEnd={() => { if (!moving.current) lockScroll(false); }}
        onTouchCancel={() => { if (!moving.current) lockScroll(false); }}
        style={{ zIndex: isMoving ? 9 : 0, opacity: isMoving ? .82 : 1, transform: translation.getTranslateTransform() }}>
        <Pressable accessibilityRole="button" accessibilityLabel={row.filename}
          accessibilityHint={selected ? 'Drag to place the photo, or tap to hide the controls' : 'Show resize and remove controls'}
          accessibilityState={{ selected }} onPress={() => { if (!moving.current) { Keyboard.dismiss(); onSelect(); } }}
          accessibilityActions={selected ? [
            { name: 'left', label: 'Align photo left' },
            { name: 'center', label: 'Put photo on its own line' },
            { name: 'right', label: 'Align photo right' },
          ] : undefined}
          onAccessibilityAction={event => { if (!busy) onAlign(photoAlignment(event.nativeEvent.actionName)); }}
          style={{ ...display, backgroundColor: colors.secondary, borderRadius: 4, overflow: 'hidden' }}>
          {availableWidth > 0 && <Image source={source} resizeMode="contain" resizeMethod="scale"
            onLoad={event => measure(event.nativeEvent.source.width, event.nativeEvent.source.height)} style={display} />}
        </Pressable>
      </Animated.View>
      {selected && !isMoving && PHOTO_CORNERS.map(corner => <ResizeHandle key={corner.name} corner={corner} scale={scale} disabled={busy}
        lockScroll={lockScroll} start={start} move={move} end={end} cancel={() => { drag.current = null; setDraftScale(null); }}
        adjust={delta => finish(Math.max(25, Math.min(100, row.scale + delta)))} />)}
    </View>
    {selected && !isMoving && <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
      <IconButton name="trash-outline" label={`Remove ${row.filename}`} onPress={onRemove} disabled={busy} />
    </View>}
  </View>;
}
export function useNoteImages(noteId: string, allowed: boolean, lockScroll: (locked: boolean) => void,
  drop: (row: NotePhotoRow, x: number, y: number) => void, align: (row: NotePhotoRow, alignment: PhotoAlignment) => void) {
  const { snapshot, store } = useBestpad();
  const user = snapshot.user;
  const local = allowed && !user && Platform.OS !== 'web';
  const canAdd = allowed && (Boolean(user) || local);
  const [rows, setRows] = useState<Row[]>([]);
  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [localReady, setLocalReady] = useState(false);
  const active = useRef(false); const busy = useRef(false); const version = useRef(0);
  const picking = useRef(false);
  const current = () => active.current && store.getSnapshot().user === user;
  const list = async (isCurrent: () => boolean): Promise<Row[]> => {
    const args = { p_note_id: noteId };
    let metadata: unknown;
    try { metadata = await rpc('list_inline_note_image_layouts', args); }
    catch (error) {
      if ((error as {code?: string})?.code !== 'PGRST202') throw error;
      try { metadata = await rpc('list_inline_note_image_files', args); }
      catch (legacyError) {
        if ((legacyError as {code?: string})?.code !== 'PGRST202') throw legacyError;
        metadata = await rpc('list_note_image_files', args);
      }
    }
    if (!Array.isArray(metadata) || metadata.length > 4 || !metadata.every(validMetadata)) throw new Error('Unexpected image response');
    const result: Row[] = [];
    // One original at a time avoids four large response parses competing with the editor.
    for (const row of metadata) {
      if (!isCurrent()) break;
      const data = await rpc<unknown>('read_note_image_file', {...args, p_image_id: row.id});
      if (!isCurrent()) break;
      if (!fromSync(data) || mediaType(data) !== row.media_type) throw new Error('Unexpected original image');
      result.push({ ...row, data });
    }
    return result;
  };
  useEffect(() => {
    active.current = true;
    const load = async () => {
      const v = ++version.current;
      if (!canAdd || busy.current || picking.current) return;
      try {
        let next: Row[];
        if (local) {
          const saved = await guestPhotos.list(noteId);
          if (!saved.every(validLocal)) throw new Error('Unexpected image response');
          next = saved;
        } else {
          next = await list(() => v === version.current && current());
        }
        if (v !== version.current || !current()) return;
        setRows(next); setLocalReady(true); setNotice('');
      } catch (error) {
        if (v === version.current && current() && local) { setNotice('Could not read photos saved on this device.'); return; }
        if (v === version.current && current() && (error as {code?:string})?.code !== 'PGRST202' &&
          !/synced, unprotected/.test((error as { message?: string })?.message || '')) setNotice(friendly(error));
      }
    };
    void load();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { active.current = false; sub.remove(); };
    // Editor keys this component by account and note; both are also dependencies here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, user, allowed]);
  async function mutate(name: string, args: Record<string, unknown>, after?: (result: unknown) => void) {
    if (!user || busy.current || !current()) return false;
    busy.current = true; version.current++; setPending(true); setNotice('Saving image…');
    try {
      const result = await rpc<unknown>(name, {p_note_id:noteId,...args});
      if (!current()) return false;
      after?.(result); setNotice(''); return true;
    } catch (error) {
      if (current()) setNotice(friendly(error));
      return false;
    } finally { busy.current = false; if (current()) setPending(false); }
  }
  async function changeLocal(change: () => void) {
    if (!current() || !store.canEditGuestPhotos(noteId) || busy.current || !localReady) return false;
    busy.current = true; version.current++; setPending(true);
    try { change(); setNotice(''); return true; }
    catch { setNotice('Could not save the photo change on this device.'); return false; }
    finally { busy.current = false; if (current()) setPending(false); }
  }
  async function add(anchor: PhotoAnchor, inserted: (id: string) => void) {
    if (!canAdd || busy.current || picking.current || rows.length >= 4 || (local && !localReady)) return;
    picking.current = true;
    Keyboard.dismiss();
    try {
      const picked = await Picker.launchImageLibraryAsync({mediaTypes:['images'], allowsEditing: false, quality:1,
        preferredAssetRepresentationMode:Picker.UIImagePickerPreferredAssetRepresentationMode.Current});
      if (picked.canceled || !current()) return;
      const image = picked.assets[0];
      if (!image) return;
      setPending(true); setNotice('Preparing image…');
      const filename = image.fileName || 'Photo';
      if (local) {
        let original: ReturnType<typeof prepareLocalOriginal>;
        try { original = prepareLocalOriginal(image); }
        catch (error) { if (current()) setNotice(error instanceof Error ? error.message : 'Could not read the original photo.'); return; }
        const { uri, type } = original;
        try {
          if (!current() || !await store.prepareGuestPhoto(noteId) || !current()) return;
        } catch { if (current()) setNotice('Could not save this note on the device.'); return; }
        const row: Row = { id: randomUUID(), filename, media_type: type, scale: 75, data: '', width: image.width, height: image.height,
          anchor_paragraph: anchor.paragraph, anchor_context: anchor.context };
        await changeLocal(() => {
          const localUri = guestPhotos.save(noteId, row, uri);
          inserted(row.id);
          setRows(current => [...current, { ...row, uri: localUri }]);
        });
        return;
      }
      let original: Awaited<ReturnType<typeof prepareOriginalForSync>>;
      try { original = await prepareOriginalForSync(image); }
      catch (error) { if (current()) setNotice(error instanceof Error && error.message === originalSyncAdvice ? error.message : 'Could not read the original photo.'); return; }
      const { data, type } = original;
      if (!current()) return;
      const workspace = store.getSnapshot().workspace;
      const note = workspace.tabs.find(item => item.id === noteId);
      if (note && starterNoteId(workspace) === noteId) store.updateNote({...note, order: Date.now()});
      await store.flush();
      await mutate('add_original_inline_note_image', {
        p_filename:filename,p_media_type:type,p_data:data,
        p_anchor_paragraph:anchor.paragraph,p_anchor_context:anchor.context,
      }, id => {
        if (typeof id !== 'string') return;
        inserted(id);
        setRows(current => [...current, { id, filename, media_type:type, scale:75, data,
          anchor_paragraph:anchor.paragraph, anchor_context:anchor.context }]);
      });
    } catch { if (current()) setNotice('Could not prepare that image. Try a JPG or PNG copy.'); }
    finally { picking.current = false; if (current()) setPending(false); }
  }
  function move(row: Row, anchor: PhotoAnchor, alignment: PhotoAlignment) {
    const placement = { alignment, anchor_paragraph: anchor.paragraph, anchor_context: anchor.context };
    if (row.anchor_paragraph === anchor.paragraph && row.anchor_context === anchor.context && photoAlignment(row.alignment) === alignment) return Promise.resolve(true);
    const update = () => setRows(current => current.map(item => item.id === row.id ? { ...item, ...placement } : item));
    if (local) return changeLocal(() => { guestPhotos.setPlacement(noteId, row.id, placement); update(); });
    return mutate('move_inline_note_image', { p_image_id: row.id, p_anchor_paragraph: anchor.paragraph,
      p_anchor_context: anchor.context, p_alignment: alignment }, update);
  }
  function render(row: Row) {
    return <Figure key={row.id} row={row} selected={selectedPhoto === row.id} onSelect={() => setSelectedPhoto(id => id === row.id ? null : row.id)} busy={pending} lockScroll={lockScroll} onMove={(x, y) => drop(row, x, y)} onAlign={alignment => align(row, alignment)}
      onScale={scale => local ? changeLocal(() => {
        const updated = {...row, scale};
        guestPhotos.setScale(noteId, row.id, scale);
        setRows(current => current.map(item => item.id === row.id ? updated : item));
      }) : mutate('set_note_image_scale', {p_image_id:row.id,p_scale:scale}, () => setRows(current => current.map(item => item.id === row.id ? {...item,scale} : item)))}
      onRemove={() => Alert.alert('Remove image?', local ? 'This removes the photo from this note.' : 'This removes the image from the note on all devices.', [
        {text:'Cancel',style:'cancel'},
        {text:'Remove',style:'destructive',onPress:() => { const remove = () => {
            setSelectedPhoto(id => id === row.id ? null : id);
            setRows(current => current.filter(item => item.id !== row.id));
          };
          if (local) void changeLocal(() => { guestPhotos.removePhoto(noteId, row.id); remove(); });
          else void mutate('remove_note_image', {p_image_id:row.id}, remove); }},
      ])} />;
  }
  return { rows: canAdd ? rows : [], canAdd, disabled: pending || rows.length >= 4 || (local && !localReady), add, notice, render, move, selectedPhoto, clearSelection: () => setSelectedPhoto(null) };
}
