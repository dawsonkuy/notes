(() => {
  const panel = document.getElementById('note-images');
  const gallery = document.getElementById('note-image-gallery');
  const status = document.getElementById('note-image-status');
  const input = document.getElementById('note-image-input');
  const add = document.getElementById('add-note-image');
  const storageBytes = 2 * 1024 * 1024;
  const maxInputBytes = 50 * 1024 * 1024;
  const maxInputPixels = 60000000;
  const maxDisplayHeight = 420;
  const normalName = /\.(?:jpe?g|png|webp|avif|hei[cf])$/i;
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
      img.alt = row.filename;
      function displayScale(value) {
        const s = Number(value) / 100;
        const ratio = img.naturalWidth / img.naturalHeight;
        img.style.width = Number.isFinite(ratio) && ratio > 0
          ? `min(${s * 100}%, ${maxDisplayHeight * ratio * s}px)`
          : `${s * 100}%`;
      }
      const controls = document.createElement('figcaption');
      const label = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = 'Size: ' + row.scale + '%';
      const slider = document.createElement('input');
      slider.type = 'range'; slider.min = 25; slider.max = 100; slider.step = 5; slider.value = row.scale;
      slider.setAttribute('aria-label', `Size of ${row.filename}`);
      slider.oninput = () => { name.textContent = 'Size: ' + slider.value + '%'; displayScale(slider.value); };
      img.onload = () => displayScale(slider.value);
      displayScale(row.scale);
      img.src = `data:${row.media_type};base64,${row.data}`;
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
    if (/four images|up to 40/.test(error?.message)) return error.message;
    if (/valid JPG|larger than|16 megapixels/.test(error?.message)) return 'This image could not be saved. Try another photo.';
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
  async function decodeImage(file) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        return { source:bitmap, width:bitmap.width, height:bitmap.height, dispose:() => bitmap.close() };
      } catch { /* The browser image decoder supports some formats that bitmap decoding does not. */ }
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    try {
      const loaded = new Promise((resolve,reject) => { img.onload=resolve; img.onerror=reject; });
      img.src = url;
      await loaded;
      return { source:img, width:img.naturalWidth, height:img.naturalHeight, dispose:() => URL.revokeObjectURL(url) };
    } catch (error) { URL.revokeObjectURL(url); throw error; }
  }
  async function prepare(file) {
    if (!normalName.test(file.name) && !/^image\/(?:jpeg|png|webp|avif|hei[cf])$/i.test(file.type)) throw new Error('Unsupported image');
    if (!file.size || file.size > maxInputBytes) throw new Error('Image exceeds the processing limit');
    const decoded = await decodeImage(file);
    try {
      const { width, height } = decoded;
      if (!width || !height || width * height > maxInputPixels) throw new Error('Image exceeds the processing limit');
      // Keep small originals. Re-encode a copy of larger photos, never the picked file.
      if (['image/jpeg','image/png'].includes(file.type) && file.size <= storageBytes && Math.max(width,height) <= 1680) return file;
      const mime = /jpe?g|hei[cf]/i.test(file.type) || /\.(?:jpe?g|hei[cf])$/i.test(file.name) ? 'image/jpeg' : 'image/png';
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image processing is not available');
      for (const edge of [1680, 1200, 840, 640]) {
        const factor = Math.min(1, edge / Math.max(width,height));
        canvas.width = Math.max(1, Math.round(width * factor)); canvas.height = Math.max(1, Math.round(height * factor));
        ctx.drawImage(decoded.source,0,0,canvas.width,canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve,mime,.84));
        if (blob?.type === mime && blob.size && blob.size <= storageBytes) return blob;
      }
      throw new Error('Could not prepare image');
    } finally { decoded.dispose(); }
  }
  add.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !scope || busy) return;
    const v = version;
    busy = true; add.disabled = true; status.textContent = 'Preparing image…';
    try {
      const prepared = await prepare(file);
      if (v !== version) return;
      const data = await read(prepared);
      if (v !== version) return;
      busy = false;
      await mutate('add_note_image', {p_media_type:prepared.type,p_filename:file.name,p_data:data});
    } catch { if (v === version) status.textContent = 'Could not prepare that image. Try a JPG or PNG copy.'; }
    finally { if (v === version) { busy = false; add.disabled = rows.length >= 4; } }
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
