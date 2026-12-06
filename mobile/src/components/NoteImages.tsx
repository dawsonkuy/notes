import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Image, Keyboard, Platform, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { File } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { guestPhotos } from '../guestPhotos';
import * as Picker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useBestpad } from '../context';
import { supabase } from '../supabase';
import { starterNoteId } from '../model';
import { Pressable } from './HapticPressable';
import type { PhotoAnchor } from '../notePhotoAnchor';
import { fitNoteImage } from '../noteImagePresentation';

type Row = { id: string; filename: string; media_type: 'image/jpeg' | 'image/png'; scale: number; data: string; anchor_paragraph?: number | null; anchor_context?: string | null };
const STORAGE_BYTES = 2 * 1024 * 1024;
const MAX_BASE64 = 4 * Math.ceil(STORAGE_BYTES / 3);
const MAX_INPUT_BYTES = 50 * 1024 * 1024;
const MAX_INPUT_PIXELS = 60000000;

function mediaType(data: string): Row['media_type'] | null {
  return data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('iVBORw0KGgo') ? 'image/png' : null;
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
    for (const edge of [1680, 1200, 840, 640]) {
      context.reset();
      if (longest > edge) context.resize(asset.width >= asset.height ? {width:edge,height:null} : {width:null,height:edge});
      const rendered = await context.renderAsync();
      try {
        const saved = await rendered.saveAsync({format,compress:.84,base64:true});
        const data = saved.base64 || '';
        const type = mediaType(data);
        if (data && type && data.length <= MAX_BASE64) return {data,type};
      } finally { rendered.release(); }
    }
  } finally { context.release(); }
  throw new Error('Could not prepare image');
}
function valid(value: unknown): value is Row {
  const row = value as Row;
  return Boolean(row) && typeof row.id === 'string' && typeof row.filename === 'string' &&
    ['image/jpeg', 'image/png'].includes(row.media_type) && Number.isInteger(row.scale) &&
    row.scale >= 25 && row.scale <= 100 && typeof row.data === 'string' &&
    row.data.length <= 2796204 && /^[A-Za-z0-9+/]+={0,2}$/.test(row.data);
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
function Figure({ row, onScale, onRemove, busy }: { row: Row; onScale: (scale: number) => Promise<boolean>; onRemove: () => void; busy: boolean }) {
  const { colors } = useBestpad();
  const [ratio, setRatio] = useState(1.4);
  const [availableWidth, setAvailableWidth] = useState(1);
  const [draftScale, setDraftScale] = useState<number | null>(null);
  const scale = draftScale ?? row.scale;
  const display = fitNoteImage(availableWidth, ratio, scale);
  return <View onLayout={event => setAvailableWidth(event.nativeEvent.layout.width)} style={{ marginTop: 10, gap: 4 }}>
    <Image accessible accessibilityLabel={row.filename} source={{ uri: `data:${row.media_type};base64,${row.data}` }}
      resizeMode="contain" onLoad={event => {
        const { width, height } = event.nativeEvent.source;
        if (width > 0 && height > 0) setRatio(width / height);
      }} style={{ ...display, borderRadius: 8 }} />
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Text style={{ color: colors.muted }}>Size: {scale}%</Text>
      <Slider accessibilityLabel={`Size of ${row.filename}`} style={{ flex: 1, minHeight: 44, marginHorizontal: 8 }}
        minimumValue={25} maximumValue={100} step={5} value={row.scale} disabled={busy}
        minimumTrackTintColor={colors.font} maximumTrackTintColor={colors.border}
        onValueChange={setDraftScale} onSlidingComplete={value => { void onScale(value).finally(() => setDraftScale(null)); }} />
      <Action label="Remove" onPress={onRemove} disabled={busy} />
    </View>
  </View>;
}
export function useNoteImages(noteId: string, allowed: boolean) {
  const { snapshot, store } = useBestpad();
  const user = snapshot.user;
  const local = allowed && !user && Platform.OS !== 'web';
  const canAdd = allowed && (Boolean(user) || local);
  const [rows, setRows] = useState<Row[]>([]);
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
        if (!Array.isArray(next) || !next.every(valid)) throw new Error('Unexpected image response');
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
      const picked = await Picker.launchImageLibraryAsync({mediaTypes:['images'], quality:.8,
        preferredAssetRepresentationMode:Picker.UIImagePickerPreferredAssetRepresentationMode.Compatible});
      if (picked.canceled || !current()) return;
      const image = picked.assets[0];
      if (!image) return;
      setPending(true); setNotice('Preparing image…');
      const { data, type } = await preparePhoto(image);
      if (!current()) return;
      const filename = image.fileName || 'Photo';
      if (local) {
        try {
          if (!await store.prepareGuestPhoto(noteId) || !current()) return;
        } catch { if (current()) setNotice('Could not save this note on the device.'); return; }
        const row: Row = { id: randomUUID(), filename, media_type: type, scale: 75, data,
          anchor_paragraph: anchor.paragraph, anchor_context: anchor.context };
        await changeLocal(() => {
          guestPhotos.save(noteId, row);
          inserted(row.id);
          setRows(current => [...current, row]);
        });
        return;
      }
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
    return <Figure key={row.id} row={row} busy={pending}
      onScale={scale => local ? changeLocal(() => {
        const updated = {...row, scale};
        guestPhotos.setScale(noteId, row.id, scale);
        setRows(current => current.map(item => item.id === row.id ? updated : item));
      }) : mutate('set_note_image_scale', {p_image_id:row.id,p_scale:scale}, () => setRows(current => current.map(item => item.id === row.id ? {...item,scale} : item)))}
      onRemove={() => Alert.alert('Remove image?', local ? 'This removes the photo from this note.' : 'This removes the image from the note on all devices.', [
        {text:'Cancel',style:'cancel'},
        {text:'Remove',style:'destructive',onPress:() => { const remove = () => setRows(current => current.filter(item => item.id !== row.id));
          if (local) void changeLocal(() => { guestPhotos.removePhoto(noteId, row.id); remove(); });
          else void mutate('remove_note_image', {p_image_id:row.id}, remove); }},
      ])} />;
  }
  return { rows: canAdd ? rows : [], canAdd, disabled: pending || rows.length >= 4 || (local && !localReady), add, notice, render };
}
