import defaultPlaylist from '../config/playlist.json' with { type: 'json' };
import { createDriveHandler } from './google-drive.mjs';

const PLAYLIST_KEY = 'config/playlist.json';
const MAX_UPLOAD = 20 * 1024 * 1024;
const MAX_PLAYLIST = 1024 * 1024;
const MIME = {
  jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp', avif:'image/avif',
  mp4:'video/mp4', webm:'video/webm', mov:'video/quicktime', m4v:'video/mp4', ogv:'video/ogg',
  mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg'
};
const json = (payload, status = 200, extra = {}) => new Response(JSON.stringify(payload), {
  status, headers: { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...extra }
});
const methodNotAllowed = allow => json({error:'Método não suportado'},405,{Allow:allow});

async function constantEqual(a,b) {
  const encoder = new TextEncoder();
  const [first,second] = await Promise.all([a,b].map(value=>crypto.subtle.digest('SHA-256',encoder.encode(value))));
  const x=new Uint8Array(first),y=new Uint8Array(second);let difference=0;
  for(let i=0;i<x.length;i++)difference|=x[i]^y[i];
  return difference===0;
}
async function requireAdmin(request,env) {
  if(!env.ADMIN_PASSWORD) return json({error:'Acesso administrativo ainda não configurado.'},503);
  let supplied='';
  try {
    const header=request.headers.get('Authorization')||'';
    if(header.startsWith('Basic '))supplied=atob(header.slice(6));
  } catch {}
  if(!await constantEqual(supplied,`admin:${env.ADMIN_PASSWORD}`))return json({error:'Autenticação necessária.'},401,{
    'WWW-Authenticate':'Basic realm="TV Signage", charset="UTF-8"'
  });
  const origin=request.headers.get('Origin');
  if(request.method!=='GET'&&request.method!=='HEAD'&&origin&&origin!==new URL(request.url).origin) {
    return json({error:'Origem não autorizada.'},403);
  }
  return null;
}
async function readJson(request, maxBytes) {
  if(!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    throw Object.assign(new Error('Content-Type deve ser application/json.'),{status:415});
  }
  if(Number(request.headers.get('Content-Length'))>maxBytes)throw Object.assign(new Error('Pedido demasiado grande.'),{status:413});
  const reader=request.body?.getReader();
  if(!reader)throw new Error('Body vazio.');
  const chunks=[];let size=0;
  while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes){await reader.cancel();throw Object.assign(new Error('Pedido demasiado grande.'),{status:413});}chunks.push(value);}
  const data=new Uint8Array(size);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
  return JSON.parse(new TextDecoder().decode(data));
}
function validPlaylist(payload) {
  if(!payload||typeof payload!=='object'||!Array.isArray(payload.items))return false;
  return payload.items.every(item=>item&&['image','video'].includes(item.type)&&typeof item.src==='string'&&item.src.length>0);
}
async function playlist(request,env) {
  if(!['GET','HEAD','POST'].includes(request.method))return methodNotAllowed('GET, HEAD, POST');
  if(request.method==='POST') {
    const auth=await requireAdmin(request,env);if(auth)return auth;
    const payload=await readJson(request,MAX_PLAYLIST);
    if(!validPlaylist(payload))return json({error:'Playlist inválida: cada item requer type (image/video) e src.'},400);
    await env.TV_STORAGE.put(PLAYLIST_KEY,JSON.stringify(payload),{httpMetadata:{contentType:'application/json; charset=utf-8'}});
    return json({ok:true});
  }
  const object=await env.TV_STORAGE.get(PLAYLIST_KEY);
  const payload=object?await object.json():defaultPlaylist;
  if(!validPlaylist(payload))throw new Error('Playlist armazenada inválida.');
  const response=json(payload);
  return request.method==='HEAD'?new Response(null,{status:200,headers:response.headers}):response;
}
async function upload(request,env) {
  if(request.method!=='POST')return methodNotAllowed('POST');
  const auth=await requireAdmin(request,env);if(auth)return auth;
  const payload=await readJson(request,Math.ceil(MAX_UPLOAD*4/3)+8192);
  if(!payload||typeof payload!=='object')return json({error:'Payload inválido.'},400);
  const filename=String(payload.filename||'').replace(/[^a-zA-Z0-9_.-]/g,'').replace(/^\.+/,'');
  const {folder,contentBase64}=payload;
  if(!['media','flyers'].includes(folder)||!filename||filename.length>240)return json({error:'Pasta ou nome de ficheiro inválido.'},400);
  const contentType=MIME[filename.split('.').pop().toLowerCase()];
  if(!contentType)return json({error:'Formato de imagem ou vídeo não suportado.'},400);
  if(typeof contentBase64!=='string'||!contentBase64.length)return json({error:'Conteúdo base64 inválido.'},400);
  if(contentBase64.length>Math.ceil(MAX_UPLOAD*4/3))return json({error:'Ficheiro excede o limite de 20 MB.'},413);
  let binary;try{binary=atob(contentBase64);}catch{return json({error:'Conteúdo base64 inválido.'},400);}
  if(!binary.length||binary.length>MAX_UPLOAD)return json({error:'Ficheiro vazio ou superior a 20 MB.'},413);
  const bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));
  // Unique keys prevent stale caches and accidental overwrites when names repeat.
  const storedName=`${crypto.randomUUID()}-${filename}`;
  await env.TV_STORAGE.put(`media/${folder}/${storedName}`,bytes,{httpMetadata:{contentType}});
  return json({ok:true,src:`./api/media/${folder}/${storedName}`});
}
async function media(request,env,path) {
  if(!['GET','HEAD'].includes(request.method))return methodNotAllowed('GET, HEAD');
  let key;try{key=decodeURIComponent(path.slice('/api/media/'.length));}catch{return json({error:'Endereço inválido.'},400);}
  if(!/^(media|flyers)\/[a-zA-Z0-9_.-]+$/.test(key))return json({error:'Ficheiro não encontrado.'},404);
  const storageKey=`media/${key}`;
  const meta=await env.TV_STORAGE.head(storageKey);
  if(!meta)return json({error:'Ficheiro não encontrado.'},404);
  const headers=new Headers({'Accept-Ranges':'bytes','Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'});
  meta.writeHttpMetadata(headers);headers.set('ETag',meta.httpEtag);
  if(request.headers.get('If-None-Match')===meta.httpEtag)return new Response(null,{status:304,headers});
  const rangeHeader=request.headers.get('Range');
  const ifRange=request.headers.get('If-Range');
  let range;
  if(rangeHeader&&(!ifRange||ifRange===meta.httpEtag)) {
    const match=/^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if(!match||(!match[1]&&!match[2])){headers.set('Content-Range',`bytes */${meta.size}`);return new Response(null,{status:416,headers});}
    let start,end;
    if(!match[1]){const suffix=Number(match[2]);start=Math.max(0,meta.size-suffix);end=meta.size-1;if(!suffix)start=meta.size;}
    else{start=Number(match[1]);end=match[2]?Math.min(Number(match[2]),meta.size-1):meta.size-1;}
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=meta.size||start>end){headers.set('Content-Range',`bytes */${meta.size}`);return new Response(null,{status:416,headers});}
    range={offset:start,length:end-start+1};headers.set('Content-Range',`bytes ${start}-${end}/${meta.size}`);
  }
  headers.set('Content-Length',String(range?range.length:meta.size));
  if(request.method==='HEAD')return new Response(null,{status:range?206:200,headers});
  const object=await env.TV_STORAGE.get(storageKey,range?{range}:undefined);
  if(!object)return json({error:'Ficheiro não encontrado.'},404);
  return new Response(object.body,{status:range?206:200,headers});
}
const handleDrive=createDriveHandler({json,readJson,requireAdmin});
export default {
  async fetch(request,env) {
    try {
      let path;
      try{path=decodeURIComponent(new URL(request.url).pathname);}catch{return json({error:'Endereço inválido.'},400);}
      if(path==='/admin.html'||path==='/admin'||path==='/admin/') {
        const auth=await requireAdmin(request,env);if(auth)return auth;
        const url=new URL(request.url);url.pathname='/admin.html';
        const response=await env.ASSETS.fetch(new Request(url,request));
        const headers=new Headers(response.headers);headers.set('Cache-Control','no-store');
        return new Response(response.body,{status:response.status,headers});
      }
      if(path.startsWith('/api/')) {
        if(!env.TV_STORAGE)return json({error:'Armazenamento R2 não configurado.'},503);
        if(path.startsWith('/api/drive/'))return await handleDrive(request,env,path);
        if(path==='/api/playlist')return await playlist(request,env);
        if(path==='/api/upload')return await upload(request,env);
        if(path.startsWith('/api/media/'))return await media(request,env,path);
        return json({error:'Rota não encontrada.'},404);
      }
      if(path==='/') {
        const url=new URL(request.url);url.pathname='/index.html';
        return await env.ASSETS.fetch(new Request(url,request));
      }
      return await env.ASSETS.fetch(request);
    } catch(error) {
      if(error instanceof SyntaxError)return json({error:'JSON inválido.'},400);
      if(error.status)return json({error:error.message},error.status);
      console.error('Falha no serviço TV',error);
      return json({error:'Falha temporária no serviço. Tente novamente.'},500);
    }
  }
};
