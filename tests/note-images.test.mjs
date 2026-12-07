import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../'+file,import.meta.url),'utf8');
const row = {id:'test',filename:'A photo',media_type:'image/png',scale:75};
const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 120]);
const encoded = Buffer.from(bytes).toString('base64');
function setup(respond) {
  const events = {};
  function node(tag) {
    return {tag, children:[], hidden:true, dataset:{}, style:{}, classList:{toggle(){},},
      append(...items){this.children.push(...items)}, replaceChildren(...items){this.children=items},
      setAttribute(){}, closest(){return this}, scrollIntoView(){},
      querySelector(selector){return this.children.find(x => selector === 'img' ? x.tag === 'img' : '.'+x.className === selector)},
    };
  }
  const elements = {}, calls = [], blobs = [], revoked = [];
  const make = id => elements[id] ||= node(id);
  const ctx=vm.createContext({document:{getElementById:make,createElement:node,addEventListener:(k,f)=>{events[k]=f}},
    URL:{createObjectURL:blob=>{blobs.push(blob);return 'blob:'+blobs.length},revokeObjectURL:url=>revoked.push(url)},
    window:{notesClient:{rpc(name,args){
      calls.push([name,args]); return {abortSignal:()=>respond(name,args)};
    }}},Blob,atob,Uint8Array,AbortController,setTimeout,clearTimeout,
    FileReader:class { async readAsDataURL(f){this.result='data:'+f.type+';base64,'+Buffer.from(await f.arrayBuffer()).toString('base64');this.onload()} }
  });
  vm.runInContext(read('note-images.js'),ctx);
  return {show:ctx.window.BestpadNoteImages.show,calls,events,blobs,revoked,add:make('add-note-image'),input:make('note-image-input'),gallery:make('note-image-gallery')};
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('the photo button lives beside the heading controls, with no Notes images drawer',()=>{
  const html=read('index.html');
  assert.match(html,/id="editor-format-toolbar"[\s\S]*id="add-note-image"[\s\S]*?<\/div>/);
  assert.doesNotMatch(html,/<details id="note-images"/);
});

test('fetches originals lazily per note and discards late reads on sign-out', async () => {
  let finish;
  const h=setup(async name=> name==='list_note_image_files' ? {data:[row]} : new Promise(resolve=>{finish=resolve}));
  h.show('owner',{id:'note'});
  await settle();
  assert.equal(h.add.hidden,false);
  assert.deepEqual(h.calls.map(c=>c[0]),['list_note_image_files','read_note_image_file']);
  h.show(null,{id:'note'});
  finish({data:encoded});
  await settle();
  assert.equal(h.add.hidden,true);
  assert.equal(h.gallery.children.length,0);
  assert.equal(h.blobs.length,0);
});

test('loads the original bytes and only shows four corners and trash on selection',async ()=>{
  const h=setup(async name=>({data:name==='list_note_image_files'?[row]:encoded}));
  h.show('owner',{id:'note'}); await settle();
  assert.deepEqual(new Uint8Array(await h.blobs[0].arrayBuffer()),bytes);
  const figure=h.gallery.children[0], [img,tools]=figure.children;
  assert.equal(tools.hidden,true);
  assert.equal(tools.children.filter(x=>x.className==='note-image-handle').length,4);
  assert.equal(tools.children.filter(x=>x.className==='note-image-trash').length,1);
  img.naturalWidth=300; img.naturalHeight=600; img.onload();
  assert.equal(figure.style.width,'min(75%, 157.5px)');
  img.onclick();
  assert.equal(tools.hidden,false);
  tools.children[0].onkeydown({key:'ArrowDown',preventDefault(){}});
  await settle();
  assert.equal(h.calls.at(-1)[1].p_scale,70);
  h.events.pointerdown({target:{closest:()=>null}});
  assert.equal(tools.hidden,true);
  h.show(null,{id:'note'});
  assert.deepEqual(h.revoked,['blob:1']);
});

test('upload sends the chosen file unchanged and does not auto-select it',async()=>{
  let uploaded=false;
  const h=setup(async (name,args)=>{
    if(name==='add_original_note_image'){
      assert.equal(args.p_data,encoded);
      assert.equal(args.p_media_type,'image/png');
      uploaded=true;
      return {data:row.id};
    }
    if(name==='list_note_image_files') return {data:uploaded?[row]:[]};
    throw new Error('unexpected RPC');
  });
  h.show('owner',{id:'note'}); await settle();
  const file=Object.assign(new Blob([bytes],{type:'image/png'}),{name:'original.png'});
  h.input.files=[file];
  await h.input.onchange();
  assert.equal(uploaded,true);
  assert.equal(h.blobs[0],file);
  assert.equal(h.gallery.children[0].children[1].hidden,true);
});
