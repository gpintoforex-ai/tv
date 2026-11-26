import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/worker.mjs';

class Bucket {
  objects=new Map();
  async put(key,data,options={}) {
    const bytes=typeof data==='string'?new TextEncoder().encode(data):new Uint8Array(data);
    this.objects.set(key,{bytes,contentType:options.httpMetadata?.contentType});
  }
  metadata(key) {
    const value=this.objects.get(key);if(!value)return null;
    return {size:value.bytes.length,httpEtag:'"test-etag"',writeHttpMetadata(headers){headers.set('Content-Type',value.contentType||'application/octet-stream');}};
  }
  async head(key){return this.metadata(key);}
  async get(key,options={}) {
    const value=this.objects.get(key);if(!value)return null;
    const bytes=options.range?value.bytes.slice(options.range.offset,options.range.offset+options.range.length):value.bytes;
    return {...this.metadata(key),body:bytes,json:async()=>JSON.parse(new TextDecoder().decode(bytes))};
  }
}
function setup() {
  const env={TV_STORAGE:new Bucket(),ADMIN_PASSWORD:'integration-test-password',ASSETS:{fetch:async request=>new Response(`<html>${new URL(request.url).pathname}</html>`,{headers:{'Content-Type':'text/html'}})}};
  const call=(path,options={})=>worker.fetch(new Request('https://tv.test'+path,options),env);
  const authorization='Basic '+btoa('admin:'+env.ADMIN_PASSWORD);
  const post=(path,payload,extra={})=>call(path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:authorization,...extra},body:JSON.stringify(payload)});
  return {env,call,post,authorization};
}
test('TV is public, admin aliases are protected and credentials are fail closed',async()=>{
  const {env,call,authorization}=setup();
  assert.equal((await call('/')).status,200);
  for(const path of ['/admin','/admin/','/admin.html','/%61dmin.html']){
    assert.equal((await call(path)).status,401);
    assert.equal((await call(path,{headers:{Authorization:authorization}})).status,200);
  }
  delete env.ADMIN_PASSWORD;
  assert.equal((await call('/admin')).status,503);
});
test('existing playlist is fallback and authenticated changes survive subsequent reads',async()=>{
  const {call,post}=setup();
  const original=await (await call('/api/playlist')).json();
  assert.equal(original.settings.orientation,'portrait');assert.ok(original.items.length>0);
  const changed={settings:{orientation:'landscape',showClock:true,weatherPosition:'top-left'},items:[{type:'image',src:'./image.png',duration:12,schedule:{start:'22:00',end:'02:00',days:[1,3]}}]};
  assert.equal((await call('/api/playlist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(changed)})).status,401);
  assert.equal((await post('/api/playlist',changed)).status,200);
  assert.deepEqual(await (await call('/api/playlist')).json(),changed);
  assert.equal((await post('/api/playlist',{items:[{type:'bad',src:'x'}]})).status,400);
  assert.deepEqual(await (await call('/api/playlist')).json(),changed);
  assert.equal((await post('/api/playlist',changed,{Origin:'https://attacker.test'})).status,403);
});
test('uploads preserve exact bytes, use unique keys and serve video ranges and HEAD',async()=>{
  const {call,post}=setup();
  const bytes='0123456789';
  const upload={folder:'media',filename:'clip.mp4',contentBase64:btoa(bytes)};
  assert.equal((await call('/api/upload',{method:'POST'})).status,401);
  const first=await (await post('/api/upload',upload)).json();
  const second=await (await post('/api/upload',upload)).json();
  assert.notEqual(first.src,second.src);
  const path=first.src.slice(1);
  const full=await call(path);assert.equal(full.headers.get('Content-Type'),'video/mp4');assert.equal(await full.text(),bytes);
  const partial=await call(path,{headers:{Range:'bytes=2-5'}});
  assert.equal(partial.status,206);assert.equal(partial.headers.get('Content-Range'),'bytes 2-5/10');assert.equal(await partial.text(),'2345');
  const suffix=await call(path,{headers:{Range:'bytes=-3'}});assert.equal(await suffix.text(),'789');
  const head=await call(path,{method:'HEAD'});assert.equal(head.headers.get('Content-Length'),'10');assert.equal(await head.text(),'');
  assert.equal((await call(path,{headers:{Range:'bytes=99-100'}})).status,416);
  assert.equal((await call(path,{headers:{'If-None-Match':'"test-etag"'}})).status,304);
  assert.equal((await call(path,{headers:{Range:'bytes=2-5','If-Range':'"old"'}})).status,200);
});
test('invalid requests never create stored files',async()=>{
  const {env,post,call}=setup();
  for(const payload of [null,{folder:'other',filename:'x.png',contentBase64:'abc='},{folder:'flyers',filename:'x.html',contentBase64:btoa('<script>')},{folder:'flyers',filename:'x.png',contentBase64:'!bad!'}]){
    assert.equal((await post('/api/upload',payload)).status,400);
  }
  assert.equal(env.TV_STORAGE.objects.size,0);
  assert.equal((await call('/api/media/flyers/missing.png')).status,404);
  assert.equal((await call('/api/unknown')).status,404);
  assert.equal((await call('/api/drive/config')).status,401);
  assert.equal((await call('/api/drive/import',{method:'POST'})).status,401);
  assert.equal((await call('/api/playlist',{method:'DELETE'})).status,405);
});
