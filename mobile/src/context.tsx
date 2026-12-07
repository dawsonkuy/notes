import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, useColorScheme } from 'react-native';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID, getRandomBytes } from 'expo-crypto';
import type { Session } from '@supabase/supabase-js';
import { supabase, remote } from './supabase';
import { WorkspaceStore, type Snapshot } from './workspace';
import { guestPhotos } from './guestPhotos';
import { initialAppearance, palette, restoreAppearance, type Appearance } from './appearance';
import { biometricPromptInProgress, noteAppBackgrounded } from './biometric';
import { shouldLockNotes } from './appLockPolicy';
function useBestpadValue() {
  const systemMode = useColorScheme() === 'light' ? 'light' : 'dark';
  const store = useMemo(() => new WorkspaceStore(AsyncStorage, remote, randomUUID, getRandomBytes, Platform.OS === 'web' ? undefined : guestPhotos), []);
  const storeSnapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [session, setSession] = useState<Session | null>(null), [authReady, setAuthReady] = useState(false);
  const [appearance, setAppearance] = useState<Appearance>(() => initialAppearance(systemMode));
  const [appearanceReady, setAppearanceReady] = useState(false), [appearanceError, setAppearanceError] = useState('');
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [hapticsReady, setHapticsReady] = useState(false);
  const [hapticsError, setHapticsError] = useState('');
  const tapFeedback = useCallback(() => {
    if (hapticsEnabled && Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
  }, [hapticsEnabled]);
  const dragFeedback = useCallback(() => {
    if (hapticsEnabled && Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  }, [hapticsEnabled]);
  // Switching OFF is deliberately silent; switching ON gives one confirmation tick.
  const toggleHaptics = useCallback(() => {
    if (!hapticsEnabled && Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
    setHapticsEnabled(enabled => !enabled);
  }, [hapticsEnabled]);
  const appearanceWrites = useRef(Promise.resolve());
  const hapticWrites = useRef(Promise.resolve());
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem('bestpad:mobile:haptics').then(value => {
      if (alive && value !== null) setHapticsEnabled(value !== '0');
    }).catch(() => { if (alive) setHapticsError('Could not load haptic preference.'); })
      .finally(() => { if (alive) setHapticsReady(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!hapticsReady) return;
    // Serialize writes so quick on/off toggles cannot persist an older value last.
    hapticWrites.current = hapticWrites.current.then(async () => {
      try {
        await AsyncStorage.setItem('bestpad:mobile:haptics', hapticsEnabled ? '1' : '0');
        setHapticsError('');
      } catch { setHapticsError('Haptic preference could not be saved.'); }
    });
  }, [hapticsEnabled, hapticsReady]);
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem('bestpad:mobile:appearance').then(raw => { if (alive && raw) setAppearance(restoreAppearance(JSON.parse(raw), systemMode)); }).catch(() => { if (alive) setAppearanceError('Could not restore appearance.'); }).finally(() => { if (alive) setAppearanceReady(true); });
    return () => { alive = false; };
    // The system mode is the initial fallback; saved/user settings take precedence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!appearanceReady) return;
    const value = JSON.stringify(appearance);
    appearanceWrites.current = appearanceWrites.current.then(async () => { try { await AsyncStorage.setItem('bestpad:mobile:appearance', value); setAppearanceError(''); } catch { setAppearanceError('Appearance applied but could not be saved.'); } });
  }, [appearance, appearanceReady]);
  useEffect(() => {
    let alive = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, value) => { if (alive) { setSession(value); setAuthReady(true); } });
    supabase.auth.getSession().then(({ data, error }) => { if (alive) { setSession(error ? null : data.session); setAuthReady(true); } }).catch(() => { if (alive) setAuthReady(true); });
    if (AppState.currentState === 'active') supabase.auth.startAutoRefresh();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') { supabase.auth.startAutoRefresh(); void store.retry(); }
      else {
        // Face ID temporarily changes iOS to 'inactive'. Keep the already
        // unlocked note available for that system sheet; real backgrounding
        // always locks it and clears its in-memory decryption key.
        if (state === 'background') noteAppBackgrounded();
        if (shouldLockNotes(state, biometricPromptInProgress())) store.lockAll();
        supabase.auth.stopAutoRefresh();
        void store.flush();
      }
    });
    return () => { alive = false; subscription.unsubscribe(); listener.remove(); supabase.auth.stopAutoRefresh(); };
  }, [store]);
  const userId = session?.user.id || null;
  // The auth callback may select a new account before its workspace effect
  // runs. Hide previous notes even for that single render.
  const snapshot = useMemo<Snapshot>(() => authReady && storeSnapshot.user === userId
    ? storeSnapshot
    : { workspace: { tabs: [], activeId: '' }, loading: true, status: 'loading', user: userId },
  [authReady, storeSnapshot, userId]);
  useEffect(() => { if (authReady) void store.connect(userId); }, [authReady, userId, store]);
  useEffect(() => {
    if (!authReady || !userId) return;
    const refresh = () => { if (AppState.currentState === 'active') void store.refresh(); };
    const channel = supabase.channel(`mobile-notes:${userId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'note_workspaces', filter: `user_id=eq.${userId}` }, refresh).subscribe(status => { if (status === 'SUBSCRIBED') refresh(); });
    // Realtime drives fast updates; periodic reads are a slower safety net, not a constant full-workspace download.
    const timer = setInterval(refresh, 10000);
    return () => { clearInterval(timer); void supabase.removeChannel(channel); };
  }, [authReady, userId, store]);
  return { store, snapshot, session, authReady, appearance, appearanceReady, appearanceError, setAppearance,
    hapticsEnabled, setHapticsEnabled, hapticsReady, hapticsError, tapFeedback, dragFeedback, toggleHaptics,
    colors: palette(appearance) };
}
type Value = ReturnType<typeof useBestpadValue>;
const Context = createContext<Value | null>(null);
export function BestpadProvider({ children }: { children: React.ReactNode }) { const value = useBestpadValue(); return <Context.Provider value={value}>{children}</Context.Provider>; }
export function useBestpad() { const value = useContext(Context); if (!value) throw new Error('BestpadProvider missing'); return value; }

