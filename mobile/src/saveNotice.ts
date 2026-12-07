import type { Status } from './workspace';

export function saveNotice(status: Status, localCopyCurrent: boolean, localCacheFailed: boolean) {
  if (localCacheFailed) return { text: 'Local save failed. Share a backup.', warning: true };
  if (status === 'conflict') return { text: 'Sync conflict. Review in Settings.', warning: true };
  if ((status === 'offline' || status === 'local') && localCopyCurrent) return { text: 'Saved on this device', warning: false };
  return null;
}
