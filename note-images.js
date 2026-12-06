(() => {
  const panel = document.getElementById('note-images');
  const gallery = document.getElementById('note-image-gallery');
  const status = document.getElementById('note-image-status');
  const input = document.getElementById('note-image-input');
  const add = document.getElementById('add-note-image');
  const maxBytes = 2 * 1024 * 1024;
  let scope, beforeUpload, version = 0, rows = [], busy = false;
  function valid(row) {
    return row && typeof row.id === 'string' && typeof row.filename === 'string' &&
      ['image/jpeg', 'image/png'].includes(row.media_type) && Number.isInteger(row.scale) &&
      row.scale >= 25 && row.scale <= 100 && typeof row.data === 'string' &&
      row.data.length <= 2796204 && /^[A-Za-z0-9+/]+={0,2}$/.test(row.data);
  }
  function button(label, callback) {
    const item = document.createElement('button');
    item.type = 'button'; item.textContent = label; item.onclick = callback;
    return item;
  }
  async function rpc(name, args) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const { data, error } = await window.notesClient.rpc(name, args).abortSignal(controller.signal);
      if (error) throw error;
      return data;
    } finally { clearTimeout(timeout); }
  }
  function paint() {
    add.disabled = busy || rows.length >= 4;
    gallery.replaceChildren(...rows.map(row => {
      const figure = document.createElement('figure');
      const img = document.createElement('img');
      img.src = `data:${row.media_type};base64,${row.data}`;
      img.alt = row.filename;
      img.style.width = row.scale + '%';
      const controls = document.createElement('figcaption');
      const label = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = 'Size: ' + row.scale + '%';
      const slider = document.createElement('input');
      slider.type = 'range'; slider.min = 25; slider.max = 100; slider.step = 5; slider.value = row.scale;
      slider.setAttribute('aria-label', `Size of ${row.filename}`);
      slider.oninput = () => { name.textContent = 'Size: ' + slider.value + '%'; img.style.width = slider.value + '%'; };
      slider.onchange = () => mutate('set_note_image_scale', { p_image_id: row.id, p_scale: Number(slider.value) }).then(saved => {
        const next = Number(slider.value);
        if (saved) row.scale = next;
        else { slider.value = row.scale; slider.oninput(); }
      });
      label.append(name, slider);
      const remove = button('Remove', () => {
        if (confirm(`Remove “${row.filename}” from this note on all devices?`)) {
          void mutate('remove_note_image', {p_image_id: row.id}, () => { rows = rows.filter(item => item.id !== row.id); });
        }
      });
      remove.setAttribute('aria-label', `Remove ${row.filename}`);
      controls.append(label, remove);
      figure.append(img, controls);
      return figure;
    }));
  }
  function message(error) {
    if (error?.code === 'PGRST202') return 'Images aren’t available on this server yet.';
    if (/synced, unprotected/.test(error?.message)) return 'Save this note to the cloud first, then try again.';
    if (/valid JPG|larger than|four images|up to 40|16 megapixels/.test(error?.message)) return error.message;
    return 'Could not sync note images. Check your connection and try again.';
  }
  async function refresh() {
    if (!scope) return;
    const v = version, id = scope.noteId;
    status.textContent = 'Loading images…';
    try {
      const results = await rpc('list_note_images', {p_note_id: id});
      if (v !== version) return;
      if (!Array.isArray(results) || !results.every(valid)) throw new Error('Unexpected image response');
      rows = results;
      status.textContent = '';
      paint();
    } catch (error) { if (v === version) status.textContent = message(error); }
  }
  async function mutate(name, args, after) {
    if (!scope || busy) return false;
    const v = version, id = scope.noteId;
    busy = true; add.disabled = true; status.textContent = 'Saving image…';
    try {
      if (name === 'add_note_image') await beforeUpload?.();
      if (v !== version) return false;
      await rpc(name, {p_note_id: id, ...args});
      if (v !== version) return false;
      after?.();
      status.textContent = '';
      if (name === 'add_note_image') await refresh();
      else if (after) paint();
      return true;
    } catch (error) {
      if (v === version) status.textContent = message(error);
      return false;
    } finally { if (v === version) { busy = false; add.disabled = rows.length >= 4; } }
  }
  function read(file) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reject; reader.readAsDataURL(file);
    });
  }
  add.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !scope || busy) return;
    const v = version;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size < 1 || file.size > maxBytes) {
      status.textContent = 'Choose a JPG or PNG no larger than 2 MB.'; return;
    }
    try {
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(file);
        const oversized = bitmap.width * bitmap.height > 16000000;
        bitmap.close();
        if (v !== version) return;
        if (oversized) { status.textContent = 'Choose an image under 16 megapixels.'; return; }
      }
      const data = await read(file);
      if (v !== version) return;
      await mutate('add_note_image', {p_media_type:file.type,p_filename:file.name,p_data:data});
    } catch { if (v === version) status.textContent = 'Could not read the image.'; }
  };
  panel.addEventListener('toggle', () => { if (panel.open) void refresh(); });
  document.getElementById('reload-note-images').onclick = () => { if (!busy) void refresh(); };
  window.BestpadNoteImages = {
    show(user, note, flush) {
      const next = user && note && !note.sealed && !note.deletedAt ? { user, noteId: note.id } : null;
      if (next?.user === scope?.user && next?.noteId === scope?.noteId) return;
      version++; scope = next; beforeUpload = flush; rows = []; busy = false;
      panel.hidden = !next; gallery.replaceChildren(); status.textContent = '';
      if (next && panel.open) void refresh();
    }
  };
})();
