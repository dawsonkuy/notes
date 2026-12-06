import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Image, Keyboard, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import { File } from 'expo-file-system';
import * as Picker from 'expo-image-picker';
import { useBestpad } from '../context';
import { supabase } from '../supabase';
import { starterNoteId } from '../model';
import { Pressable } from './HapticPressable';

type Row = { id: string; filename: string; media_type: 'image/jpeg' | 'image/png'; scale: number; data: string };
const LIMIT = 2 * 1024 * 1024;
function valid(row: Row) {
  return row && typeof row.id === 'string' && typeof row.filename === 'string' &&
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
  if (/valid JPG|larger than|four images|up to 40|16 megapixels/.test(message)) return message;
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
  const [draftScale, setDraftScale] = useState<number | null>(null);
  const scale = draftScale ?? row.scale;
  return <View style={{ marginTop: 10, gap: 4 }}>
    <Image accessible accessibilityLabel={row.filename} source={{ uri: `data:${row.media_type};base64,${row.data}` }}
      resizeMode="contain" onLoad={event => {
        const { width, height } = event.nativeEvent.source;
        if (width > 0 && height > 0) setRatio(width / height);
      }} style={{ width: `${scale}%`, aspectRatio: ratio, maxHeight: 500, borderRadius: 8 }} />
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
export function NoteImages({ noteId }: { noteId: string }) {
  const { snapshot, store, colors } = useBestpad();
  const user = snapshot.user;
  const [rows, setRows] = useState<Row[]>([]);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const active = useRef(false); const busy = useRef(false); const version = useRef(0);
  const current = () => active.current && store.getSnapshot().user === user;
  useEffect(() => {
    active.current = true;
    const load = async () => {
      const v = ++version.current;
      if (!user || busy.current) return;
      try {
        const next = await rpc<Row[]>('list_note_images', {p_note_id:noteId});
        if (v !== version.current || !current()) return;
        if (!Array.isArray(next) || !next.every(valid)) throw new Error('Unexpected image response');
        setRows(next); setNotice('');
      } catch (error) {
        if (v === version.current && current() && (error as {code?:string})?.code !== 'PGRST202' &&
          !/synced, unprotected/.test((error as { message?: string })?.message || '')) setNotice(friendly(error));
      }
    };
    void load();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { active.current = false; sub.remove(); };
    // Editor keys this component by account and note; both are also dependencies here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, user]);
  async function mutate(name: string, args: Record<string, unknown>, after?: () => void) {
    if (!user || busy.current || !current()) return false;
    busy.current = true; version.current++; setPending(true); setNotice('Saving image…');
    try {
      await rpc(name, {p_note_id:noteId,...args});
      if (!current()) return false;
      after?.(); setNotice(''); return true;
    } catch (error) {
      if (current()) setNotice(friendly(error));
      return false;
    } finally { busy.current = false; if (current()) setPending(false); }
  }
  async function add() {
    if (!user || busy.current) return;
    Keyboard.dismiss();
    try {
      const picked = await Picker.launchImageLibraryAsync({mediaTypes:['images'], quality:.8,
        preferredAssetRepresentationMode:Picker.UIImagePickerPreferredAssetRepresentationMode.Compatible});
      if (picked.canceled || !current()) return;
      const image = picked.assets[0];
      if (!image) return;
      const file = image.file || new File(image.uri);
      if (!file.size || file.size > LIMIT || image.width * image.height > 16000000) {
        setNotice('Choose a JPG or PNG no larger than 2 MB and 16 megapixels.'); return;
      }
      const data = image.file
        ? await new Promise<string>((resolve,reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = reject; reader.readAsDataURL(image.file!);
        })
        : await (file as File).base64();
      if (!current()) return;
      const type = data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('iVBORw0KGgo') ? 'image/png' : null;
      if (!type || data.length > 2796204) { setNotice('Choose a JPG or PNG no larger than 2 MB.'); return; }
      const workspace = store.getSnapshot().workspace;
      const note = workspace.tabs.find(item => item.id === noteId);
      if (note && starterNoteId(workspace) === noteId) store.updateNote({...note, order: Date.now()});
      await store.flush();
      const saved = await mutate('add_note_image', {p_filename:image.fileName || 'Photo',p_media_type:type,p_data:data});
      if (saved && current()) {
        const v = ++version.current;
        const next = await rpc<Row[]>('list_note_images', {p_note_id:noteId});
        if (v === version.current && current() && Array.isArray(next) && next.every(valid)) setRows(next);
      }
    } catch { if (current()) setNotice('Could not load that image. Try again.'); }
  }
  if (!user) return null;
  return <View style={{ borderTopWidth: 1, borderColor: colors.border, marginTop: 20, paddingTop: 8 }}>
    <View style={{ flexDirection:'row', justifyContent:'space-between', alignItems:'center' }}>
      <Text accessibilityRole="header" style={{ color:colors.font, fontWeight:'600' }}>Note images</Text>
      <Action label="Add image" onPress={() => { void add(); }} disabled={pending || rows.length >= 4} />
    </View>
    <Text style={{ color:colors.muted, fontSize:12 }}>JPG or PNG, up to 2 MB each. Images sync across devices.</Text>
    {notice ? <Text accessibilityRole="alert" style={{color:colors.font, marginTop:5}}>{notice}</Text> : null}
    {rows.map(row => <Figure key={row.id} row={row} busy={pending}
      onScale={scale => mutate('set_note_image_scale', {p_image_id:row.id,p_scale:scale}, () => setRows(current => current.map(item => item.id === row.id ? {...item,scale} : item)))}
      onRemove={() => Alert.alert('Remove image?', 'This removes the image from the note on all devices.', [
        {text:'Cancel',style:'cancel'},
        {text:'Remove',style:'destructive',onPress:() => { void mutate('remove_note_image',{p_image_id:row.id},() => setRows(current => current.filter(item => item.id !== row.id))); }},
      ])} />)}
  </View>;
}
