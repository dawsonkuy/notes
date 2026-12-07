import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Image, Keyboard, Modal, Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { File } from 'expo-file-system';
import { SafeAreaView } from 'react-native-safe-area-context';
import { randomUUID } from 'expo-crypto';
import { guestPhotos } from '../guestPhotos';
import { isOriginalPhotoType, originalPhotoType, type OriginalPhotoType } from '../originalPhotoType';
import * as Picker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useBestpad } from '../context';
import { supabase } from '../supabase';
import { starterNoteId } from '../model';
import { Pressable } from './HapticPressable';
import type { PhotoAnchor } from '../notePhotoAnchor';
import { fitNoteImage, imageRatio, NOTE_PREVIEW_EDGE, notePreviewResize, photoCornerScale } from '../noteImagePresentation';
import { storedPhotoSize } from '../storedPhotoSize';

type Row = { id: string; filename: string; media_type: OriginalPhotoType; scale: number; data: string; uri?: string; previewUri?: string; width?: number; height?: number; anchor_paragraph?: number | null; anchor_context?: string | null };
const STORAGE_BYTES = 2 * 1024 * 1024;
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
async function preparePhoto(asset: Picker.ImagePickerAsset) {
  const file = asset.file || new File(asset.uri);
  const longest = Math.max(asset.width, asset.height);
  if (!longest || file.size > MAX_INPUT_BYTES || asset.width * asset.height > MAX_INPUT_PIXELS ||
      /gif|svg/i.test(asset.mimeType || '') || /\.(?:gif|svg)$/i.test(asset.fileName || '')) {
    throw new Error('Image cannot be processed safely');
  }
  if (file.size > 0 && file.size <= STORAGE_BYTES && longest <= 1680) {
    const raw = asset.file
      ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject; reader.readAsDataURL(asset.file!);
      })
      : await (file as File).base64();
    const type = mediaType(raw);
    if (type && raw.length <= MAX_BASE64) return {data:raw,type};
  }
  // Keep transparency for PNG/WebP/AVIF; Photos-compatible HEIC still becomes JPEG.
  const alpha = /png|webp|avif/i.test(asset.mimeType || '') || /\.(?:png|webp|avif)$/i.test(asset.fileName || asset.uri);
  const format = alpha ? SaveFormat.PNG : SaveFormat.JPEG;
  const context = ImageManipulator.manipulate(asset.uri);
  try {
    for (const [edge, compress] of [[2560, .96], [2048, .94], [1680, .91], [1260, .89], [960, .87], [640, .84]]) {
      context.reset();
      if (longest > edge) context.resize(asset.width >= asset.height ? {width:edge,height:null} : {width:null,height:edge});
      const rendered = await context.renderAsync();
      try {
        const saved = await rendered.saveAsync({format,compress,base64:true});
        const data = saved.base64 || '';
        const type = mediaType(data);
        if (data && type && data.length <= MAX_BASE64) return {data,type};
      } finally { rendered.release(); }
    }
  } finally { context.release(); }
  throw new Error('Could not prepare image');
}
function valid(value: unknown, local: boolean): value is Row {
  const row = value as Row;
  return Boolean(row) && typeof row.id === 'string' && typeof row.filename === 'string' &&
    isOriginalPhotoType(row.media_type) && (local || row.media_type === 'image/jpeg' || row.media_type === 'image/png') && Number.isInteger(row.scale) &&
    row.scale >= 25 && row.scale <= 100 && typeof row.data === 'string' &&
    ((local && typeof row.uri === 'string' && row.uri.startsWith('file://')) ||
     (row.data.length <= MAX_BASE64 && /^[A-Za-z0-9+/]+={0,2}$/.test(row.data)));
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
  if (/valid JPG|larger than|16 megapixels/.test(message)) return 'This image could not be saved. Try another photo.';
  return 'Could not sync note images. Check your connection and try again.';
}
function Action({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useBestpad();
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={{ paddingHorizontal: 9, minHeight: 44, justifyContent: 'center', opacity: disabled ? .45 : 1 }}>
    <Text style={{ color: colors.font }}>{label}</Text>
  </Pressable>;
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
// Decode at most one large photo concurrently, and only for the open note.
let previewWork: Promise<void> = Promise.resolve();
function queuePreview(work: () => Promise<void>) {
  previewWork = previewWork.then(work).catch(() => undefined);
}
const CLOUD_PREVIEW_LIMIT = 4 * 1024 * 1024;
const cloudPreviews = new Map<string, string>();
let cloudScope: string | null = null;
let stopCloudScope: (() => void) | undefined;
type BestpadStore = ReturnType<typeof useBestpad>['store'];
function setCloudScope(store: BestpadStore, user: string) {
  if (cloudScope === user) return;
  stopCloudScope?.();
  cloudPreviews.clear();
  cloudScope = user;
  stopCloudScope = store.subscribe(() => {
    if (store.getSnapshot().user === user) return;
    cloudPreviews.clear();
    cloudScope = null;
    stopCloudScope?.();
    stopCloudScope = undefined;
  });
}
function cacheCloudPreview(key: string, uri: string) {
  if (uri.length > CLOUD_PREVIEW_LIMIT / 2) return;
  cloudPreviews.delete(key);
  cloudPreviews.set(key, uri);
  let total = Array.from(cloudPreviews.values()).reduce((sum, value) => sum + value.length, 0);
  for (const [id, value] of cloudPreviews) {
    if (total <= CLOUD_PREVIEW_LIMIT && cloudPreviews.size <= 12) break;
    total -= value.length;
    cloudPreviews.delete(id);
  }
}
async function makePreview(noteId: string, row: Row, sourceUri: string, width: number, height: number, active: () => boolean) {
  if (!notePreviewResize(width, height) || !active()) return undefined;
  // iOS uses ImageIO thumbnail decoding for files and data URLs. Never write the
  // cloud original to disk or overwrite the guest file with its smaller derivative.
  const context = ImageManipulator.manipulate(sourceUri, { maxWidth: NOTE_PREVIEW_EDGE, maxHeight: NOTE_PREVIEW_EDGE });
  try {
    const rendered = await context.renderAsync();
    try {
      if (!active()) return undefined;
      const { uri, base64 } = await rendered.saveAsync({
        format: row.media_type === 'image/png' ? SaveFormat.PNG : SaveFormat.JPEG, compress: .9, base64: !row.uri,
      });
      try {
        if (!active()) return undefined;
        if (row.uri) return guestPhotos.savePreview(noteId, row.id, row.media_type, uri);
        return base64 && base64.length <= CLOUD_PREVIEW_LIMIT / 2 ? `data:${row.media_type};base64,${base64}` : undefined;
      } finally { const temp = new File(uri); if (temp.exists) temp.delete(); }
    } finally { rendered.release(); }
  } finally { context.release(); }
}
function Figure({ noteId, row, selected, onSelect, onScale, onRemove, busy, lockScroll }: {
  noteId: string; row: Row; selected: boolean; onSelect: () => void;
  onScale: (scale: number) => Promise<boolean>; onRemove: () => void;
  busy: boolean; lockScroll: (locked: boolean) => void;
}) {
  const { colors, snapshot, store } = useBestpad();
  const user = snapshot.user;
  const cloudKey = user && `${noteId}:${row.id}`;
  const cachedCloud = Platform.OS === 'ios' && cloudScope === user && cloudKey ? cloudPreviews.get(cloudKey) : undefined;
  const dimensions = useMemo(() => row.width && row.height && imageRatio(row.width, row.height)
    ? { width: row.width, height: row.height }
    : Platform.OS === 'ios' && !row.uri ? storedPhotoSize(row.data, row.media_type) : undefined,
  [row.width, row.height, row.uri, row.data, row.media_type]);
  const viewport = useWindowDimensions();
  const [naturalRatio, setNaturalRatio] = useState(() => imageRatio(dimensions?.width, dimensions?.height));
  const [previewUri, setPreviewUri] = useState(row.previewUri || cachedCloud);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [viewError, setViewError] = useState(false);
  const generate = Platform.OS === 'ios' && !row.previewUri &&
    (Boolean(row.uri) || Boolean(dimensions && notePreviewResize(dimensions.width, dimensions.height)));
  const [sourceReady, setSourceReady] = useState(Boolean(row.previewUri || cachedCloud) || !generate);
  const ratio = naturalRatio ?? 1;
  const [availableWidth, setAvailableWidth] = useState(0);
  const [draftScale, setDraftScale] = useState<number | null>(null);
  const drag = useRef<{ scale: number; width: number; height: number } | null>(null);
  const saving = useRef(false);
  const source = useMemo(() => ({ uri: row.uri || `data:${row.media_type};base64,${row.data}` }), [row.uri, row.data, row.media_type]);
  const previewSource = useMemo(() => previewUri && !previewFailed ? { uri: previewUri } : source, [previewUri, previewFailed, source]);
  useEffect(() => {
    let active = true;
    const current = () => active && store.getSnapshot().user === user;
    if (user && generate) setCloudScope(store, user);
    const cached = cloudKey && cloudScope === user ? cloudPreviews.get(cloudKey) : undefined;
    if (cached) { setPreviewUri(cached); setSourceReady(true); return; }
    if (!generate) {
      if (!dimensions) {
        void Image.getSize(row.previewUri || source.uri).then(({ width, height }) => {
          if (current()) setNaturalRatio(value => value ?? imageRatio(width, height));
        }).catch(() => undefined);
      }
      return () => { active = false; };
    }
    // Let the editor lay out first. Missing/corrupt derivatives fall back to the saved original.
    const idle = setTimeout(() => queuePreview(async () => {
      if (!current()) return;
      try {
        const size = dimensions ?? await Image.getSize(source.uri);
        if (!current()) return;
        setNaturalRatio(value => value ?? imageRatio(size.width, size.height));
        const preview = await makePreview(noteId, row, source.uri, size.width, size.height, current);
        if (current() && preview) {
          if (cloudKey && cloudScope === user) cacheCloudPreview(cloudKey, preview);
          setPreviewUri(preview);
        }
      } finally { if (current()) setSourceReady(true); }
    }), 50);
    return () => { active = false; clearTimeout(idle); };
  // Row data is immutable except for scale/anchor; those should not re-run the decoder.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudKey, dimensions, generate, noteId, row.id, row.previewUri, source.uri, store, user]);
  const scale = draftScale ?? row.scale;
  const photoWidth = Math.max(1, availableWidth - PHOTO_INSET * 2);
  const full = fitNoteImage(photoWidth, ratio, 100);
  const display = fitNoteImage(photoWidth, ratio, scale);
  function openOriginal() {
    Keyboard.dismiss();
    if (row.uri && Platform.OS === 'ios') {
      void new File(row.uri).preview().catch(() => { setViewError(false); setShowOriginal(true); });
    } else {
      setViewError(false);
      setShowOriginal(true);
    }
  }
  function measure(width: number, height: number) {
    setNaturalRatio(value => value ?? imageRatio(width, height));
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
  const inline = sourceReady && availableWidth > 0 ? <Image source={previewSource} resizeMode="contain" resizeMethod="scale"
    onLoad={event => measure(event.nativeEvent.source.width, event.nativeEvent.source.height)}
    onError={() => { if (previewUri && !previewFailed) setPreviewFailed(true); }} style={display} /> : null;
  return <View onLayout={event => setAvailableWidth(event.nativeEvent.layout.width)} style={{ marginTop: 6 }}>
    <View style={{ width: display.width + PHOTO_INSET * 2, height: display.height + PHOTO_INSET * 2,
      alignSelf: 'center', padding: PHOTO_INSET }}>
      {Platform.OS === 'ios' ? <Pressable accessibilityRole="button" accessibilityLabel={row.filename}
        accessibilityHint={selected ? 'Open the original photo' : 'Select photo to show its controls'}
        accessibilityState={{ selected }} onPress={() => {
          Keyboard.dismiss();
          if (selected) openOriginal(); else onSelect();
        }} style={{ ...display, backgroundColor: colors.secondary, borderRadius: 4, overflow: 'hidden' }}>
        {inline}
      </Pressable> : <View accessible accessibilityLabel={row.filename}>{inline}</View>}
      {selected && PHOTO_CORNERS.map(corner => <ResizeHandle key={corner.name} corner={corner} scale={scale} disabled={busy}
        lockScroll={lockScroll} start={start} move={move} end={end} cancel={() => { drag.current = null; setDraftScale(null); }}
        adjust={delta => finish(Math.max(25, Math.min(100, row.scale + delta)))} />)}
    </View>
    {selected && <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
      {Platform.OS === 'ios' && <Action label="View original" onPress={openOriginal} />}
      <Action label="Remove" onPress={onRemove} disabled={busy} />
    </View>}
    {showOriginal && <Modal animationType="fade" visible onRequestClose={() => setShowOriginal(false)}>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
        <Pressable accessibilityRole="button" onPress={() => setShowOriginal(false)}
          style={{ alignSelf: 'flex-end', paddingHorizontal: 20, minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '600' }}>Done</Text>
        </Pressable>
        {viewError ? <Text accessibilityRole="alert" style={{ color: '#fff', margin: 24 }}>Could not display this photo. It is still saved in the note.</Text>
          : <ScrollView centerContent minimumZoomScale={1} maximumZoomScale={5} bouncesZoom contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
            <Image accessible accessibilityLabel={row.filename} source={source} resizeMode="contain" resizeMethod="scale"
              onError={() => setViewError(true)} style={{ width: viewport.width, height: Math.min(viewport.height * .8, viewport.width / ratio) }} />
          </ScrollView>}
      </SafeAreaView>
    </Modal>}
  </View>;
}
export function useNoteImages(noteId: string, allowed: boolean, lockScroll: (locked: boolean) => void) {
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
  const list = async () => {
    try { return await rpc<Row[]>('list_inline_note_images', {p_note_id:noteId}); }
    catch (error) {
      if ((error as {code?: string})?.code !== 'PGRST202') throw error;
      return rpc<Row[]>('list_note_images', {p_note_id:noteId});
    }
  };
  useEffect(() => {
    active.current = true;
    const load = async () => {
      const v = ++version.current;
      if (!canAdd || busy.current || picking.current) return;
      try {
        const next = local ? await guestPhotos.list(noteId) : await list();
        if (v !== version.current || !current()) return;
        if (!Array.isArray(next) || !next.every(row => valid(row, local))) throw new Error('Unexpected image response');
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
      const { data, type } = await preparePhoto(image);
      if (!current()) return;
      const workspace = store.getSnapshot().workspace;
      const note = workspace.tabs.find(item => item.id === noteId);
      if (note && starterNoteId(workspace) === noteId) store.updateNote({...note, order: Date.now()});
      await store.flush();
      await mutate('add_inline_note_image', {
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
  function render(row: Row) {
    return <Figure key={row.id} noteId={noteId} row={row} selected={Platform.OS !== 'ios' || selectedPhoto === row.id} onSelect={() => setSelectedPhoto(row.id)} busy={pending} lockScroll={lockScroll}
      onScale={scale => local ? changeLocal(() => {
        const updated = {...row, scale};
        guestPhotos.setScale(noteId, row.id, scale);
        setRows(current => current.map(item => item.id === row.id ? updated : item));
      }) : mutate('set_note_image_scale', {p_image_id:row.id,p_scale:scale}, () => setRows(current => current.map(item => item.id === row.id ? {...item,scale} : item)))}
      onRemove={() => Alert.alert('Remove image?', local ? 'This removes the photo from this note.' : 'This removes the image from the note on all devices.', [
        {text:'Cancel',style:'cancel'},
        {text:'Remove',style:'destructive',onPress:() => { const remove = () => {
            if (user && cloudScope === user) cloudPreviews.delete(`${noteId}:${row.id}`);
            setRows(current => current.filter(item => item.id !== row.id));
          };
          if (local) void changeLocal(() => { guestPhotos.removePhoto(noteId, row.id); remove(); });
          else void mutate('remove_note_image', {p_image_id:row.id}, remove); }},
      ])} />;
  }
  return { rows: canAdd ? rows : [], canAdd, disabled: pending || rows.length >= 4 || (local && !localReady), add, notice, render };
}
