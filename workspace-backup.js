(() => {
  const MAX_BYTES = 4 * 1024 * 1024;
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const hasId = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
  const validRef = value => value == null || hasId(value);
  const textFields = ['customName', 'deletedAt'];
  function parse(raw) {
    if (raw.length > MAX_BYTES) throw new Error('This backup is too large for the web importer.');
    let file;
    try { file = JSON.parse(raw.replace(/^\uFEFF/, '')); }
    catch { throw new Error('This file is not valid JSON.'); }
    const data = file?.format === 'bestpad-workspace-backup' && file.version === 1
      ? file.workspace : file?.format == null ? file : null;
    const invalid = () => { throw new Error('Select a valid BestPad JSON backup. No notes were changed.'); };
    if (!record(data) || !Array.isArray(data.tabs) || !Array.isArray(data.folders ?? []) ||
        data.tabs.length > 10000 || (data.folders?.length ?? 0) > 2000 ||
        (!data.tabs.length && !data.folders?.length)) invalid();
    const ids = new Set();
    for (const item of [...data.tabs, ...(data.folders ?? [])]) {
      if (!record(item) || !hasId(item.id) || ids.has(item.id)) invalid();
      ids.add(item.id);
    }
    if (!data.tabs.every(n => typeof n.text === 'string' && typeof n.filename === 'string' &&
        validRef(n.folderId) && textFields.every(k => n[k] == null || typeof n[k] === 'string') &&
        (n.content == null || Array.isArray(n.content)) && (n.sealed == null || record(n.sealed))) ||
        !(data.folders ?? []).every(f => typeof f.name === 'string' && validRef(f.parentId))) invalid();
    return { tabs: data.tabs, folders: data.folders ?? [], activeId: data.activeId };
  }

  function merge(current, incoming, starterId = null) {
    const existingNotes = new Set(current.tabs.map(n => n.id));
    const existingFolders = new Set(current.folders.map(f => f.id));
    const newNotes = incoming.tabs.filter(n => !existingNotes.has(n.id));
    const newFolders = incoming.folders.filter(f => !existingFolders.has(f.id));
    if (newNotes.some(n => existingFolders.has(n.id)) || newFolders.some(f => existingNotes.has(f.id))) {
      throw new Error('A note and folder share an ID. Nothing was imported.');
    }
    const skipped = incoming.tabs.length - newNotes.length;
    if (!newNotes.length && !newFolders.length) return { workspace: current, added: 0, skipped, foldersAdded: 0 };
    const folderIds = new Set([...existingFolders, ...newFolders.map(f => f.id)]);
    const folders = newFolders.map(f => ({
      id: f.id, name: f.name, parentId: folderIds.has(f.parentId) ? f.parentId : null,
      ...(Number.isFinite(f.order) ? { order: f.order } : {}), ...(f.pinned === true ? { pinned: true } : {}),
    }));
    // New folders cannot close a parent loop, including through an existing orphan.
    const parents = new Map([...current.folders, ...folders].map(f => [f.id, f.parentId]));
    const checked = new Set();
    for (const f of folders) {
      const path = new Set();
      let id = f.id;
      while (id && !checked.has(id)) {
        if (path.has(id)) throw new Error('The backup contains a folder loop. Nothing was imported.');
        path.add(id);
        id = parents.get(id);
      }
      for (const visited of path) checked.add(visited);
    }
    const notes = newNotes.map(n => ({
      id: n.id, text: n.text, filename: n.filename,
      customName: n.customName === undefined ? (n.filename === 'Untitled' ? null : n.filename) : n.customName,
      folderId: folderIds.has(n.folderId) ? n.folderId : null,
      ...(Number.isFinite(n.order) ? { order: n.order } : {}), ...(n.pinned === true ? { pinned: true } : {}),
      ...(n.deletedAt ? { deletedAt: n.deletedAt } : {}),
      ...(n.content ? { content: n.content } : {}), ...(n.sealed ? { sealed: n.sealed } : {}),
    }));
    const live = notes.filter(n => !n.deletedAt);
    const next = live.find(n => n.id === incoming.activeId) ?? live[0];
    const replaceStarter = starterId !== null && next;
    const tabs = [...current.tabs.filter(n => !replaceStarter || n.id !== starterId), ...notes];
    return {
      workspace: { tabs, folders: [...current.folders, ...folders], activeId: replaceStarter ? next.id : current.activeId },
      added: notes.length, skipped, foldersAdded: folders.length,
    };
  }
  window.BestpadBackup = Object.freeze({ MAX_BYTES, parse, merge });
})();
