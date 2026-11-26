import test from 'node:test';
import assert from 'node:assert/strict';
import {createDriveHandler} from '../cloudflare/google-drive.mjs';

function fixture({metadata={},downloadBytes='photo-data',googleStatus=200}={}) {
  const stored=new Map(),calls=[];
  const env={TV_STORAGE:{
    async get(key){return stored.has(key)?{json:async()=>JSON.parse(new TextDecoder().decode(stored.get(key).bytes))}:null;},
    async put(key,value,options){
      const bytes=typeof value==='string'?new TextEncoder().encode(value):new Uint8Array(await new Response(value).arrayBuffer());
      stored.set(key,{bytes,options});
    }
  }};
  const handler=createDriveHandler({
    json:(data,status=200)=>new Response(JSON.stringify(data),{status}),
    readJson:request=>request.json(),
    requireAdmin:async request=>request.headers.get('Authorization')==='Basic admin'?null:new Response(null,{status:401}),
    makeFixedStream:()=>new TransformStream(),
    fetchGoogle:async(url,options)=>{
      calls.push({url:String(url),options});
      if(googleStatus!==200)return new Response('Google error',{status:googleStatus});
      if(new URL(url).searchParams.get('alt')==='media')return new Response(downloadBytes);
      return Response.json({id:'file01',name:'Fotografia de teste.png',mimeType:'image/png',size:String(downloadBytes.length),capabilities:{canDownload:true},trashed:false,...metadata});
    }
  });
  const call=async(path,payload,authorized=true)=>{
    const request=new Request('https://tv.test'+path,{method:payload===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(authorized?{Authorization:'Basic admin'}:{})},body:payload===undefined?undefined:JSON.stringify(payload)});
    try{return await handler(request,env,path);}catch(error){return new Response(JSON.stringify({error:error.message}),{status:error.status||500});}
  };
  const configure=()=>call('/api/drive/config',{clientId:'test-client.apps.googleusercontent.com',apiKey:'AIza'+'x'.repeat(35),appId:'123456789'});
  const importFile=(extra={})=>call('/api/drive/import',{fileId:'file01',accessToken:'temporary-google-token',...extra});
  return {stored,calls,call,configure,importFile};
}
test('configuration is admin-only, validated and stored separately from the playlist',async()=>{
  const {call,configure,stored}=fixture();
  assert.equal((await call('/api/drive/config',undefined,false)).status,401);
  assert.equal((await call('/api/drive/import',{},false)).status,401);
  assert.equal((await (await call('/api/drive/config')).json()).configured,false);
  assert.equal((await call('/api/drive/config',{clientId:'invalid'})).status,400);
  assert.equal(stored.size,0);
  assert.equal((await configure()).status,200);
  const current=await (await call('/api/drive/config')).json();assert.equal(current.configured,true);assert.equal(current.config.appId,'123456789');
  assert.deepEqual([...stored.keys()],['integrations/google-drive.json']);
});
test('selected image is copied exactly, and tokens and Google IDs are never persisted',async()=>{
  const {configure,importFile,calls,stored}=fixture();await configure();
  const response=await importFile({resourceKey:'resource_key'});assert.equal(response.status,200);
  const data=await response.json();assert.equal(data.item.type,'image');assert.match(data.item.src,/^\.\/api\/media\/flyers\/.+\.png$/);
  const key='media/'+data.item.src.slice('./api/media/'.length);
  assert.equal(new TextDecoder().decode(stored.get(key).bytes),'photo-data');
  assert.equal(stored.get(key).options.httpMetadata.contentType,'image/png');
  assert.equal(calls.length,2);
  assert.equal(new URL(calls[0].url).hostname,'www.googleapis.com');
  assert.equal(calls[0].options.headers.Authorization,'Bearer temporary-google-token');
  assert.equal(calls[0].options.headers['X-Goog-Drive-Resource-Keys'],'file01/resource_key');
  for(const object of stored.values())assert.doesNotMatch(new TextDecoder().decode(object.bytes),/temporary-google-token|file01/);
  assert.doesNotMatch(JSON.stringify(data),/temporary-google-token|file01/);
});
test('video import uses a stream and larger-than-upload sizes are supported',async()=>{
  const {configure,importFile,stored}=fixture({metadata:{name:'Clip.mp4',mimeType:'video/mp4'}});await configure();
  const data=await (await importFile()).json();assert.equal(data.item.type,'video');assert.match(data.item.src,/\/media\/.+\.mp4$/);
  const entry=stored.get('media/'+data.item.src.slice('./api/media/'.length));assert.equal(entry.bytes.length,10);
  const config=await (await fixture().call('/api/drive/config')).json();assert.equal(config.maxImportBytes,500*1024*1024);
});
test('invalid IDs, denied downloads, unsupported documents and oversized files are rejected',async()=>{
  const base=fixture();assert.equal((await base.importFile()).status,409);await base.configure();
  assert.equal((await base.importFile({fileId:'https://attacker.test/file'})).status,400);assert.equal(base.calls.length,0);
  assert.equal((await base.importFile({accessToken:'secret\r\nheader'})).status,400);
  for(const metadata of [{capabilities:{canDownload:false}},{trashed:true},{mimeType:'text/html'},{mimeType:'application/vnd.google-apps.document'},{size:'0'},{size:String(501*1024*1024)}]){
    const item=fixture({metadata});await item.configure();assert.ok((await item.importFile()).status>=400);assert.equal(item.stored.size,1);assert.equal(item.calls.length,1);
  }
});
test('Google authorization and availability failures are reported without exposing tokens',async()=>{
  for(const [googleStatus,status] of [[401,401],[403,403],[404,403],[500,502]]){
    const item=fixture({googleStatus});await item.configure();const response=await item.importFile();assert.equal(response.status,status);assert.doesNotMatch(await response.text(),/temporary-google-token/);assert.equal(item.stored.size,1);
  }
});
test('incomplete or oversized streams never persist an imported file',async()=>{
  for(const size of ['5','20']){
    const item=fixture({metadata:{size}});await item.configure();const response=await item.importFile();assert.ok(response.status>=400);assert.equal(item.stored.size,1);
  }
});
