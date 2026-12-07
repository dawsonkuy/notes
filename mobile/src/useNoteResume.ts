import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, type ScrollView } from 'react-native';
import { router, useFocusEffect, usePathname } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useBestpad } from './context';
import { createNoteResumeStorage, resumableNote, resumeDestination, resumeOffset, resumeTarget, type NoteResume } from './noteResume';

const resumeStorage = createNoteResumeStorage(AsyncStorage);

// Runs once per app launch, not on every trip back to the library.
export function useResumeOnLaunch(navigationReady: boolean) {
  const pathname = usePathname();
  const { authReady, snapshot, store } = useBestpad();
  const user = snapshot.user;
  const attempted = useRef(false);
  const [cached, setCached] = useState<{ user: string | null; position: NoteResume | null }>();
  useEffect(() => {
    if (Platform.OS !== 'ios' || attempted.current || !navigationReady || pathname !== '/' || !authReady) return;
    let alive = true;
    void resumeStorage.read(user).then(position => { if (alive) setCached({ user, position }); });
    return () => { alive = false; };
  }, [authReady, navigationReady, pathname, user]);
  useEffect(() => {
    if (Platform.OS !== 'ios' || attempted.current || !navigationReady) return;
    // Explicit routes, including deep links and taps while startup is in flight, win.
    if (pathname !== '/') { attempted.current = true; return; }
    if (!authReady || snapshot.loading || !cached || cached.user !== user) return;
    attempted.current = true;
    const position = resumeDestination(cached.position, snapshot.workspace.tabs);
    if (!position) return;
    if (snapshot.workspace.activeId !== position.id) store.activate(position.id);
    router.push({ pathname: '/editor/[id]', params: { id: position.id, resumeY: String(position.y) } });
  }, [authReady, cached, navigationReady, pathname, snapshot.loading, snapshot.workspace.activeId, snapshot.workspace.tabs, store, user]);
}

export function useRememberProtectedNote(id: string, protectedNote: boolean) {
  const { snapshot: { user } } = useBestpad();
  useFocusEffect(useCallback(() => {
    if (Platform.OS === 'ios' && id && protectedNote) void resumeStorage.forget(user);
  }, [id, protectedNote, user]));
}

export function useEditorResume(id: string, initialY: number, scroll: import('react').RefObject<import('react').ComponentRef<typeof ScrollView> | null>) {
  const { store, snapshot: { user } } = useBestpad();
  const dimensions = useRef({ content: 0, viewport: 0 });
  const pending = useRef(Platform.OS === 'ios' && initialY > 0 ? initialY : null);
  const applied = useRef(-1);
  const offset = useRef(initialY);
  const active = useRef(false);
  const lastWrittenY = useRef<number | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persist = useCallback(() => {
    const y = resumeOffset(offset.current);
    if (y === lastWrittenY.current) return;
    const workspace = store.getSnapshot();
    if (workspace.user !== user || !resumableNote(workspace.workspace.tabs.find(note => note.id === id))) return;
    lastWrittenY.current = y;
    void resumeStorage.save(user, id, y);
  }, [id, store, user]);
  const flush = useCallback(() => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; }
    persist();
  }, [persist]);
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'ios') return;
    active.current = true;
    lastWrittenY.current = undefined;
    persist();
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') flush(); });
    return () => { active.current = false; listener.remove(); flush(); };
  }, [flush, persist]));

  function applyPosition() {
    const y = pending.current;
    if (y === null || !scroll.current) return;
    const { content, viewport } = dimensions.current;
    const target = resumeTarget(y, content, viewport);
    if (target === null || applied.current === target) return;
    applied.current = target;
    scroll.current.scrollTo({ x: 0, y: target, animated: false });
  }
  return {
    onViewport(height: number) { dimensions.current.viewport = height; applyPosition(); },
    onContent(_width: number, height: number) { dimensions.current.content = height; applyPosition(); },
    onScroll(y: number) {
      if (!active.current) return;
      // Native may report zero or a temporary clamp while photos reserve their space.
      if (pending.current !== null && Math.abs(y - pending.current) > 1) return;
      offset.current = y;
      if (pending.current !== null) pending.current = null;
      if (timer.current === null && resumeOffset(y) !== lastWrittenY.current) {
        timer.current = setTimeout(() => { timer.current = null; if (active.current) persist(); }, 250);
      }
    },
    takeControl(y: number) {
      if (pending.current !== null) { pending.current = null; offset.current = y; }
    },
  };
}
