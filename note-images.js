(() => {
  const gallery = document.getElementById('note-image-gallery');
  const status = document.getElementById('note-image-status');
  const input = document.getElementById('note-image-input');
  const add = document.getElementById('add-note-image');
  const formats = ['image/jpeg', 'image/png'];
  const maxBytes = 16 * 1024 * 1024;
  const maxHeight = 420;
  let scope, beforeUpload, version = 0, rows = [], busy = false, selected = null;
  const urls = new Map();
  const controls = () => { add.disabled = busy || rows.length >= 4; };
  function announce(text) { status.textContent = text; status.hidden = !text; }
  function dataBlob(data, type) {
    if (typeof data !== 'string' || !data.length || data.length > Math.ceil(maxBytes / 3) * 4) throw Error('Invalid image');
    const raw = atob(data);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], {type});
  }
  function clearUrls() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }
  function button(label, className) {
    const node = document.createElement('button');
    node.type = 'button'; node.className = className; node.setAttribute('aria-label', label);
    return node;
  }
  async function rpc(name, args) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const {data, error} = await window.notesClient.rpc(name, args).abortSignal(controller.signal);
      if (error) throw error;
      return data;
    } finally { clearTimeout(timeout); }
  }
  function select(id) {
    selected = id;
    for (const figure of gallery.children) {
      const isSelected = figure.dataset.imageId === id;
      figure.classList.toggle('selected', isSelected);
      figure.querySelector('.note-image-tools').hidden = !isSelected;
      figure.querySelector('img').setAttribute('aria-pressed', String(isSelected));
    }
  }
  function paint() {
    controls();
    gallery.hidden = urls.size === 0;
    gallery.closest('.writing-area').classList.toggle('has-note-images', urls.size > 0);
    gallery.replaceChildren(...rows.filter(row => urls.has(row.id)).map(row => {
      const figure = document.createElement('figure');
      figure.dataset.imageId = row.id;
      const img = document.createElement('img');
      img.alt = row.filename; img.tabIndex = 0; img.draggable = false; img.setAttribute('role','button');
      const tools = document.createElement('div'); tools.className = 'note-image-tools';
      const display = scale => {
        const ratio = img.naturalWidth / img.naturalHeight;
        const fraction = scale / 100;
        figure.style.width = Number.isFinite(ratio) && ratio > 0
          ? `min(${scale}%, ${maxHeight * ratio * fraction}px)` : `${scale}%`;
      };
      const saveScale = async scale => {
        if (scale === row.scale || busy) { display(row.scale); return; }
        busy = true; controls();
        const v = version;
        try {
          await rpc('set_note_image_scale',{p_note_id:scope.noteId,p_image_id:row.id,p_scale:scale});
          if (v === version) { row.scale = scale; announce(''); }
        } catch (e) { if (v === version) { display(row.scale); announce(message(e)); } }
        finally { if (v === version) { busy = false; controls(); } }
      };
      display(row.scale);
      img.onload = () => display(row.scale);
      img.src = urls.get(row.id);
      img.onclick = () => select(row.id);
      img.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); select(row.id); } };
      for (const corner of ['nw','ne','sw','se']) {
        const handle = button('Resize image: ' + corner, 'note-image-handle');
        handle.dataset.corner = corner;
        handle.onpointerdown = e => {
          if (busy || e.button !== 0) return;
          e.preventDefault();
          handle.setPointerCapture(e.pointerId);
          const box = figure.getBoundingClientRect(), x = e.clientX, y = e.clientY, id = e.pointerId;
          if (!box.width || !box.height) return;
          let next = row.scale;
          const sx = corner.endsWith('w') ? -1 : 1, sy = corner.startsWith('n') ? -1 : 1;
          const move = ev => {
            if (ev.pointerId !== id) return;
            const dx = sx * (ev.clientX - x), dy = sy * (ev.clientY - y);
            const factor = (dx * box.width + dy * box.height) / (box.width ** 2 + box.height ** 2);
            next = Math.min(100, Math.max(25, Math.round(row.scale * (1 + factor))));
            display(next);
          };
          const stop = ev => {
            if (ev.pointerId !== id) return;
            for (const type of ['pointerup','pointercancel','lostpointercapture']) handle.removeEventListener(type,stop);
            handle.removeEventListener('pointermove',move);
            if (ev.type === 'pointerup') void saveScale(next); else display(row.scale);
          };
          handle.addEventListener('pointermove',move);
          for (const type of ['pointerup','pointercancel','lostpointercapture']) handle.addEventListener(type,stop);
        };
        handle.onkeydown = e => {
          if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key) || busy) return;
          e.preventDefault();
          const next = Math.max(25,Math.min(100,row.scale + (['ArrowRight','ArrowUp'].includes(e.key) ? 5 : -5)));
          display(next); void saveScale(next);
        };
        tools.append(handle);
      }
      const trash = button(`Remove ${row.filename}`, 'note-image-trash');
      trash.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18m-15 0 1 14h10l1-14M9 6V3h6v3m-5 4v6m4-6v6"/></svg>';
      trash.onclick = async () => {
        if (busy || !confirm(`Remove “${row.filename}” from this note on all devices?`)) return;
        busy = true; controls();
        const v = version;
        try {
          await rpc('remove_note_image',{p_note_id:scope.noteId,p_image_id:row.id});
          if(v !== version) return;
          URL.revokeObjectURL(urls.get(row.id)); urls.delete(row.id);
          rows = rows.filter(item => item.id !== row.id);
          selected = null; announce(''); paint();
        } catch(e) { if(v === version) announce(message(e)); }
        finally { if(v === version) {busy = false; controls();} }
      };
      tools.append(trash);
      figure.append(img, tools);
      return figure;
    }));
    select(selected);
  }
  function message(error) {
    if (error?.code === 'PGRST202') return 'Images aren’t available on this server yet.';
    if (/synced, unprotected/i.test(error?.message)) return 'Save this note to the cloud first, then try again.';
    if (/four images|up to 40|valid JPG|megapixels|16 MiB/i.test(error?.message)) return error.message;
    return 'Could not sync note images. Check your connection and try again.';
  }
  function valid(row) {
    return row && typeof row.id === 'string' && typeof row.filename === 'string' &&
      formats.includes(row.media_type) && Number.isInteger(row.scale) && row.scale >= 25 && row.scale <= 100;
  }
  async function refresh() {
    if (!scope) return;
    const v = version, id = scope.noteId;
    try {
      const result = await rpc('list_note_image_files',{p_note_id:id});
      if(v !== version) return;
      if (!Array.isArray(result) || !result.every(valid)) throw Error('Unexpected image listing');
      rows = result;
      await Promise.all(rows.map(async row => {
        if (urls.has(row.id)) return;
        const data = await rpc('read_note_image_file',{p_note_id:id,p_image_id:row.id});
        if(v === version) urls.set(row.id,URL.createObjectURL(dataBlob(data,row.media_type)));
      }));
      if(v === version) { announce(''); paint(); }
    } catch(e) { if(v === version) { paint(); announce(message(e)); } }
    finally { if(v === version) {busy = false; controls();} }
  }
  function read(file) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }
  add.onclick = () => { if (!busy) input.click(); };
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !scope || busy) return;
    const type = file.type || (/\.png$/i.test(file.name) ? 'image/png' : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '');
    if (!formats.includes(type) || !file.size || file.size > maxBytes) {
      announce('Choose an original JPG or PNG up to 16 MiB. BestPad won’t compress it.'); return;
    }
    busy = true; controls(); announce('Saving original image…');
    const v = version, id = scope.noteId;
    try {
      const data = await read(file);
      if(v !== version) return;
      await beforeUpload?.();
      if(v !== version) return;
      const newId = await rpc('add_original_note_image',{p_note_id:id,p_filename:file.name,p_media_type:type,p_data:data});
      if(v !== version) return;
      urls.set(newId,URL.createObjectURL(file));
      selected = null;
      await refresh();
      if(v === version) gallery.lastElementChild?.scrollIntoView({block:'nearest'});
    } catch(e) { if(v === version) announce(message(e)); }
    finally { if(v === version) {busy = false; controls();} }
  };
  document.addEventListener('pointerdown',e => {
    if (selected && !e.target.closest('.note-image-gallery figure')) select(null);
  });
  document.addEventListener('keydown',e => { if(e.key === 'Escape' && selected) select(null); });
  window.BestpadNoteImages = {
    show(user,note,flush) {
      const next = user && note && !note.sealed && !note.deletedAt ? {user,noteId:note.id} : null;
      if (next?.user === scope?.user && next?.noteId === scope?.noteId) return;
      version++; scope = next; beforeUpload = flush; rows = []; busy = Boolean(next); selected = null;
      clearUrls(); add.hidden = !next;
      // Keep the photo button usable if Quill did not load.
      if(next) add.closest('[role="toolbar"]').hidden = false;
      announce(''); paint();
      if(next) void refresh();
    }
  };
})();
