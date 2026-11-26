import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const base='http://127.0.0.1:8787';
const vars=await readFile(new URL('../.dev.vars',import.meta.url),'utf8');
const password=/^ADMIN_PASSWORD="([^"]+)"/m.exec(vars)?.[1];
assert.ok(password,'Credenciais locais em falta');
const headers={Authorization:'Basic '+btoa('admin:'+password),'Content-Type':'application/json'};
const post=(path,payload)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(payload)});
const page=await fetch(base+'/');assert.equal(page.status,200);assert.match(page.headers.get('Content-Type'),/text\/html/);
assert.match(await page.text(),/videoPlayer/);
assert.equal((await fetch(base+'/admin.html')).status,401);
const admin=await fetch(base+'/admin.html',{headers});assert.equal(admin.status,200);assert.match(await admin.text(),/Painel de Gestão/);
assert.equal((await fetch(base+'/.dev.vars')).status,404);
assert.equal((await fetch(base+'/server.py')).status,404);
assert.equal((await fetch(base+'/package.json')).status,404);
const original=await (await fetch(base+'/api/playlist')).json();
assert.ok(Array.isArray(original.items));
for(const item of original.items){
  const response=await fetch(new URL(item.src,base+'/'));assert.equal(response.status,200,`Media indisponível: ${item.src}`);
  await response.arrayBuffer();
}
const sample='0123456789';
const uploaded=await post('/api/upload',{folder:'media',filename:'smoke-range.mp4',contentBase64:btoa(sample)});
assert.equal(uploaded.status,200);const data=await uploaded.json();assert.equal(data.ok,true);
const mediaUrl=new URL(data.src,base+'/');
assert.equal(await (await fetch(mediaUrl)).text(),sample);
const range=await fetch(mediaUrl,{headers:{Range:'bytes=2-5'}});assert.equal(range.status,206);assert.equal(range.headers.get('Content-Range'),'bytes 2-5/10');assert.equal(await range.text(),'2345');
const head=await fetch(mediaUrl,{method:'HEAD'});assert.equal(head.status,200);assert.equal(head.headers.get('Content-Length'),'10');
const cached=await fetch(mediaUrl,{headers:{'If-None-Match':head.headers.get('ETag')}});assert.equal(cached.status,304);
try{
  const changed={...original,items:[...original.items,{type:'video',src:data.src}]};
  assert.equal((await post('/api/playlist',changed)).status,200);
  assert.deepEqual(await (await fetch(base+'/api/playlist')).json(),changed);
}finally{assert.equal((await post('/api/playlist',original)).status,200);}
assert.deepEqual(await (await fetch(base+'/api/playlist')).json(),original);
console.log('PASS: Worker local, HTML, administração protegida, assets privados excluídos, playlist, media existente, upload, bytes, Range, HEAD, cache e reposição da playlist.');
