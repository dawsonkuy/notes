import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../'+file,import.meta.url),'utf8');
const image = {id:'test',filename:'A photo',media_type:'image/png',scale:75,data:'iVBORw0KGgo='};
function setup(list) {
  function node() {
    return { events:{}, children:[], open:false, hidden:true, textContent:'',style:{},
      append(...items){this.children.push(...items);}, replaceChildren(...items){this.children=items;},
      setAttribute(){}, addEventListener(key,fn){this.events[key]=fn;} };
  }
  const elements={}; const calls=[]; const make = id => elements[id] ||= node();
  const ctx=vm.createContext({document:{getElementById:make,createElement:node},window:{notesClient:{rpc(name,args){
    calls.push([name,args]); return {abortSignal:()=>list()};
  }}},AbortController,setTimeout,clearTimeout});
  vm.runInContext(read('note-images.js'),ctx);
  return {show:ctx.window.BestpadNoteImages.show,calls,panel:make('note-images'),gallery:make('note-image-gallery')};
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('web loads only the open gallery and never renders a late result after sign-out', async () => {
  let respond;
  const harness=setup(() => new Promise(resolve => { respond=resolve; }));
  harness.show('owner',{id:'note'});
  assert.equal(harness.calls.length,0);
  assert.equal(harness.panel.hidden,false);
  harness.panel.open=true;
  harness.panel.events.toggle();
  assert.equal(harness.calls.length,1);
  harness.show(null,{id:'note'});
  respond({data:[image]});
  await settle();
  assert.equal(harness.panel.hidden,true);
  assert.equal(harness.gallery.children.length,0);
});

test('sealed notes never load and untrusted MIME is not rendered', async () => {
  const harness=setup(async () => ({data:[{...image,media_type:'image/svg+xml'}]}));
  harness.panel.open=true;
  harness.show('owner',{id:'note',sealed:{}});
  assert.equal(harness.calls.length,0);
  harness.show('owner',{id:'note'});
  await settle();
  assert.equal(harness.calls.length,1);
  assert.equal(harness.gallery.children.length,0);
});

test('portrait size scales against the height cap, with note width also bounding the result', async () => {
  const harness = setup(async () => ({data:[image]}));
  harness.panel.open = true;
  harness.show('owner', {id:'note'});
  await settle();
  const [picture, caption] = harness.gallery.children[0].children;
  const slider = caption.children[0].children[1];
  picture.naturalWidth = 300;
  picture.naturalHeight = 600;
  picture.onload();
  assert.equal(picture.style.width, 'min(75%, 157.5px)');
  slider.value = 50; slider.oninput();
  assert.equal(picture.style.width, 'min(50%, 105px)');
  picture.naturalWidth = 1200;
  picture.naturalHeight = 600;
  picture.onload();
  assert.equal(picture.style.width, 'min(50%, 420px)');
});
