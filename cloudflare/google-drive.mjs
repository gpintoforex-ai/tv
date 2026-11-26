const CONFIG_KEY = 'integrations/google-drive.json';
const MAX_IMPORT = 500 * 1024 * 1024;
const EXTENSIONS = new Map([
  ['image/jpeg','jpg'],['image/png','png'],['image/gif','gif'],['image/webp','webp'],['image/avif','avif'],
  ['video/mp4','mp4'],['video/webm','webm'],['video/quicktime','mov'],['video/x-m4v','m4v'],['video/ogg','ogv']
]);
const fail = (message,status=400) => Object.assign(new Error(message),{status});

export function createDriveHandler({json,readJson,requireAdmin,fetchGoogle=(...args)=>fetch(...args),makeFixedStream=size=>new FixedLengthStream(size)}) {
  async function getConfig(env) {
    const object=await env.TV_STORAGE.get(CONFIG_KEY);
    return object?await object.json():null;
  }
  async function google(url,accessToken,resourceKey,fileId) {
    const headers={Authorization:`Bearer ${accessToken}`};
    if(resourceKey)headers['X-Goog-Drive-Resource-Keys']=`${fileId}/${resourceKey}`;
    const response=await fetchGoogle(url,{headers,redirect:'error'});
    if(response.ok)return response;
    await response.body?.cancel();
    if(response.status===401)throw fail('A sessão Google expirou. Escolha novamente os ficheiros.',401);
    if(response.status===403||response.status===404)throw fail('O Google não permitiu aceder a este ficheiro. Confirme a seleção e a permissão para descarregar.',403);
    throw fail('O Google Drive está temporariamente indisponível. Tente novamente.',502);
  }
  return async function handleDrive(request,env,path) {
    const auth=await requireAdmin(request,env);if(auth)return auth;
    if(path==='/api/drive/config') {
      if(request.method==='GET') {
        const config=await getConfig(env);
        return json({configured:Boolean(config),config:config||null,maxImportBytes:MAX_IMPORT});
      }
      if(request.method!=='POST')return json({error:'Método não suportado.'},405,{Allow:'GET, POST'});
      const payload=await readJson(request,8192);
      const config={clientId:String(payload?.clientId||'').trim(),apiKey:String(payload?.apiKey||'').trim(),appId:String(payload?.appId||'').trim()};
      if(!/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(config.clientId)||config.clientId.length>256)throw fail('Client ID Google inválido. Use um cliente OAuth do tipo Aplicação Web.');
      if(!/^[a-zA-Z0-9_-]{20,256}$/.test(config.apiKey))throw fail('Chave de API Google inválida.');
      if(!/^\d{5,30}$/.test(config.appId))throw fail('Indique o número do projeto Google Cloud, apenas com algarismos.');
      await env.TV_STORAGE.put(CONFIG_KEY,JSON.stringify(config),{httpMetadata:{contentType:'application/json'}});
      return json({ok:true});
    }
    if(path!=='/api/drive/import')return json({error:'Rota não encontrada.'},404);
    if(request.method!=='POST')return json({error:'Método não suportado.'},405,{Allow:'POST'});
    if(!await getConfig(env))throw fail('Configure primeiro a ligação ao Google Drive.',409);
    const payload=await readJson(request,16384);
    const fileId=String(payload?.fileId||'');
    const accessToken=String(payload?.accessToken||'');
    const resourceKey=String(payload?.resourceKey||'');
    if(!/^[a-zA-Z0-9_-]{5,256}$/.test(fileId))throw fail('Identificador de ficheiro inválido.');
    if(!accessToken||accessToken.length>8192||/[\r\n]/.test(accessToken))throw fail('Autorização Google em falta ou inválida.');
    if(resourceKey&&!/^[a-zA-Z0-9_-]{1,256}$/.test(resourceKey))throw fail('Referência de acesso Google inválida.');
    const metadataUrl=new URL(`https://www.googleapis.com/drive/v3/files/${fileId}`);
    metadataUrl.searchParams.set('fields','id,name,mimeType,size,capabilities(canDownload),trashed');
    metadataUrl.searchParams.set('supportsAllDrives','true');
    const response=await google(metadataUrl,accessToken,resourceKey,fileId);
    const metadata=await response.json();
    if(metadata.id!==fileId||metadata.trashed||metadata.capabilities?.canDownload!==true)throw fail('Este ficheiro não permite descarregamento.',403);
    const extension=EXTENSIONS.get(metadata.mimeType);
    if(!extension)throw fail('Escolha uma fotografia JPG, PNG, GIF, WebP ou AVIF, ou um vídeo MP4, WebM, MOV, M4V ou OGV.');
    const size=Number(metadata.size);
    if(!Number.isSafeInteger(size)||size<=0)throw fail('O ficheiro está vazio ou não tem um tamanho válido.');
    if(size>MAX_IMPORT)throw fail('O ficheiro excede o limite de 500 MB para importação.',413);
    const type=metadata.mimeType.startsWith('image/')?'image':'video';
    const folder=type==='image'?'flyers':'media';
    const stem=String(metadata.name||'ficheiro').replace(/\.[^.]*$/,'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,100)||'ficheiro';
    const storedName=`${crypto.randomUUID()}-${stem}.${extension}`;
    const downloadUrl=new URL(metadataUrl);downloadUrl.searchParams.delete('fields');downloadUrl.searchParams.set('alt','media');
    const download=await google(downloadUrl,accessToken,resourceKey,fileId);
    if(!download.body)throw fail('O Google Drive devolveu um ficheiro vazio.',502);
    const reportedSize=download.headers.get('Content-Length');
    if(reportedSize!==null&&Number(reportedSize)!==size){await download.body.cancel();throw fail('O ficheiro foi alterado durante a importação. Volte a selecioná-lo.',409);}
    let received=0;
    const limited=download.body.pipeThrough(new TransformStream({
      transform(chunk,controller){received+=chunk.byteLength;if(received>size)throw fail('O ficheiro foi alterado durante a importação.',409);controller.enqueue(chunk);},
      flush(){if(received!==size)throw fail('A transferência ficou incompleta. Tente novamente.',502);}
    }));
    const fixed=makeFixedStream(size);
    // Keep file contents streamed: large videos never enter a base64/ArrayBuffer in the Worker.
    const transfer=limited.pipeTo(fixed.writable);
    const save=env.TV_STORAGE.put(`media/${folder}/${storedName}`,fixed.readable,{httpMetadata:{contentType:metadata.mimeType}});
    await Promise.all([transfer,save]);
    // No Google tokens, file IDs or account details are stored in R2 or the playlist.
    return json({ok:true,item:{type,src:`./api/media/${folder}/${storedName}`},name:String(metadata.name||storedName),size});
  };
}
