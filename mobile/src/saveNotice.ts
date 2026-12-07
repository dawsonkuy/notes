import type { Status } from './workspace';

export function saveNotice(status: Status, localCopyCurrent: boolean, localCacheFailed: boolean) {
  if (localCacheFailed) return { text: 'Local save failed. Export a backup in Settings.', warning: true };
  if (status === 'conflict') return { text: 'Sync conflict. Export a backup in Settings.', warning: true };
  if ((status === 'offline' || status === 'local') && localCopyCurrent) return { text: 'Saved on this device', warning: false };
  return null;
}
