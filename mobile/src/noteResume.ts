import { isTrashed, type Note } from './model';

export type NoteResume = { id: string; y: number };
type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

const maxOffset = 10_000_000;
export function resumeOffset(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(maxOffset, Math.round(value))
    : 0;
}

export function resumableNote(note: Note | undefined): note is Note {
  return !!note && !note.sealed && !isTrashed(note);
}

export function resumeDestination(position: NoteResume | null, notes: readonly Note[]) {
  return position && resumableNote(notes.find(note => note.id === position.id)) ? position : null;
}

export function resumeTarget(y: number, contentHeight: number, viewportHeight: number) {
  if (!(contentHeight > 0 && viewportHeight > 0)) return null;
  return Math.min(y, Math.max(0, contentHeight - viewportHeight));
}

export function createNoteResumeStorage(storage: Storage) {
  const key = (user: string | null) => 'bestpad:mobile:resume:' + (user === null ? 'guest' : 'user:' + encodeURIComponent(user));
  let writes = Promise.resolve();
  const enqueue = (action: () => Promise<void>) => {
    writes = writes.then(action).catch(() => undefined);
    return writes;
  };
  return {
    async read(user: string | null): Promise<NoteResume | null> {
      try {
        await writes;
        const raw = await storage.getItem(key(user));
        if (!raw) return null;
        const value = JSON.parse(raw);
        if (typeof value?.id !== 'string' || !value.id || value.id.length > 256) return null;
        return { id: value.id, y: resumeOffset(value.y) };
      } catch { return null; }
    },
    save(user: string | null, id: string, y: number) {
      return enqueue(() => storage.setItem(key(user), JSON.stringify({ id, y: resumeOffset(y) })));
    },
    forget(user: string | null) {
      return enqueue(() => storage.removeItem(key(user)));
    },
  };
}
