(() => {
  'use strict';
  const choose=document.getElementById('driveChooseBtn');
  const status=document.getElementById('driveStatus');
  const results=document.getElementById('driveResults');
  const setup=document.getElementById('driveSetup');
  const form=document.getElementById('driveConfigForm');
  const save=document.getElementById('driveSaveConfigBtn');
  const clientId=document.getElementById('driveClientId');
  const apiKey=document.getElementById('driveApiKey');
  const appId=document.getElementById('driveAppId');
  const duration=document.getElementById('driveDuration');
  document.getElementById('driveOrigin').textContent=location.origin;
  document.getElementById('driveReferrer').textContent=location.origin+'/*';
  const SCOPE='https://www.googleapis.com/auth/drive.file';
  const MIME_TYPES='image/jpeg,image/png,image/gif,image/webp,image/avif,video/mp4,video/webm,video/quicktime,video/x-m4v,video/ogg';
  let config=null,tokenClient=null,busy=false,librariesPromise=null;

  function message(text,error=false){status.textContent=text;status.classList.toggle('error',error);}
  function setBusy(value){busy=value;choose.disabled=value||!tokenClient;save.disabled=value;duration.disabled=value;}
  async function request(path,options={}){
    const response=await fetch(path,{cache:'no-store',...options});
    const content=await response.json();
    if(!response.ok)throw new Error(content.error||`Falha na ligação (HTTP ${response.status}).`);
    return content;
  }
  function loadScript(src){
    return new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src=src;script.async=true;
      const timer=setTimeout(()=>{script.remove();reject(new Error('O carregamento do Google demorou demasiado. Atualize a página.'));},20000);
      script.onload=()=>{clearTimeout(timer);resolve();};
      script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('Não foi possível carregar o Google. Verifique a ligação e os bloqueadores do navegador.'));};
      document.head.append(script);
    });
  }
  async function loadLibraries(){
    if(!librariesPromise)librariesPromise=(async()=>{
      await Promise.all([
        window.google?.accounts?.oauth2?Promise.resolve():loadScript('https://accounts.google.com/gsi/client'),
        window.gapi?Promise.resolve():loadScript('https://apis.google.com/js/api.js')
      ]);
      if(!window.google?.picker)await new Promise((resolve,reject)=>window.gapi.load('picker',{
        callback:resolve,onerror:()=>reject(new Error('Não foi possível abrir o seletor Google.')),
        timeout:20000,ontimeout:()=>reject(new Error('O seletor Google demorou demasiado. Atualize a página.'))
      }));
    })().catch(error=>{librariesPromise=null;throw error;});
    return librariesPromise;
  }
  async function configurePicker(){
    choose.disabled=true;tokenClient=null;
    if(!config){setup.open=true;message('Configure a ligação abaixo para escolher ficheiros da sua conta Google.');return;}
    message('A preparar o seletor Google…');
    await loadLibraries();
    tokenClient=window.google.accounts.oauth2.initTokenClient({
      client_id:config.clientId,scope:SCOPE,include_granted_scopes:false,
      callback:response=>{
        if(response.error||!response.access_token){setBusy(false);message('A autorização Google não foi concluída. Pode tentar novamente.',true);return;}
        if(!window.google.accounts.oauth2.hasGrantedAllScopes(response,SCOPE)){setBusy(false);message('Autorize o acesso aos ficheiros que escolher para continuar.',true);return;}
        openPicker(response.access_token);
      },
      error_callback:error=>{setBusy(false);message(error.type==='popup_closed'?'Ligação ao Google cancelada.':'O navegador não abriu o login Google. Permita janelas pop-up para este site.',error.type!=='popup_closed');}
    });
    setBusy(false);message('Ligação configurada. Escolha as fotografias e os vídeos que quer importar.');
  }
  function openPicker(token){
    try{
      const view=new window.google.picker.DocsView(window.google.picker.ViewId.DOCS)
        .setIncludeFolders(true).setSelectFolderEnabled(false).setMimeTypes(MIME_TYPES);
      const picker=new window.google.picker.PickerBuilder()
        .addView(view).setOAuthToken(token).setDeveloperKey(config.apiKey).setAppId(config.appId)
        .setOrigin(location.origin).setLocale('pt-PT').setTitle('Escolher fotografias e vídeos para a TV')
        .enableFeature(window.google.picker.Feature.MULTISELECT_ENABLED)
        .setCallback(data=>{
          if(data.action===window.google.picker.Action.CANCEL){token='';setBusy(false);message('Seleção cancelada.');}
          if(data.action===window.google.picker.Action.PICKED){
            picker.setVisible(false);
            const selected=data.docs||[];
            const currentToken=token;token='';
            void importFiles(selected,currentToken);
          }
        }).build();
      picker.setVisible(true);message('Escolha os ficheiros na janela do Google Drive.');
    }catch{token='';setBusy(false);message('Não foi possível abrir o Google Drive. Confirme os dados da configuração.',true);}
  }
  async function importFiles(files,token){
    results.replaceChildren();
    let imported=0,failed=0;
    try{
      const seconds=Math.min(3600,Math.max(1,Number(duration.value)||10));
      for(let i=0;i<files.length;i++){
        const file=files[i];
        message(`A importar ${i+1} de ${files.length}: ${file.name||'ficheiro'}… Mantenha esta página aberta.`);
        const result=document.createElement('li');result.textContent=`${file.name||'Ficheiro'}: a importar…`;results.append(result);
        try{
          const data=await request('./api/drive/import',{
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({fileId:file.id,resourceKey:file.resourceKey||'',accessToken:token})
          });
          if(data.item.type==='image')data.item.duration=seconds;
          document.dispatchEvent(new CustomEvent('tv-drive-imported',{detail:{items:[data.item]}}));
          imported++;result.textContent=`${data.name||file.name}: importado e adicionado à playlist.`;
        }catch(error){failed++;result.classList.add('error');result.textContent=`${file.name||'Ficheiro'}: ${error.message}`;}
      }
      message(imported?`${imported} ficheiro(s) importado(s)${failed?`; ${failed} não importado(s)`:''}. Clique em «Guardar playlist» para aplicar na TV.`:'Não foi importado nenhum ficheiro. Consulte os resultados abaixo.',failed>0);
    }finally{token='';setBusy(false);}
  }
  choose.addEventListener('click',()=>{
    if(busy||!tokenClient)return;
    setBusy(true);message('A abrir a autorização Google…');
    try{tokenClient.requestAccessToken({prompt:''});}catch{setBusy(false);message('Não foi possível abrir a autorização Google. Atualize a página.',true);}
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    setBusy(true);message('A guardar a configuração…');
    try{
      const next={clientId:clientId.value.trim(),apiKey:apiKey.value.trim(),appId:appId.value.trim()};
      await request('./api/drive/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});
      config=next;setup.open=false;await configurePicker();
    }catch(error){message(error.message,true);}finally{setBusy(false);}
  });
  void (async()=>{
    try{
      const data=await request('./api/drive/config');config=data.config;
      if(config){clientId.value=config.clientId;apiKey.value=config.apiKey;appId.value=config.appId;}
      await configurePicker();
    }catch(error){message(error.message,true);setup.open=true;}
  })();
})();
