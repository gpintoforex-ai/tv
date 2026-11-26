import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root=new URL('../',import.meta.url);
try{await access(new URL('.dev.vars',root));console.log('Configuração de administrador local já existe.');}
catch{
  const password=randomBytes(24).toString('base64url');
  await mkdir(new URL('.local/',root),{recursive:true});
  await writeFile(new URL('.dev.vars',root),`ADMIN_PASSWORD="${password}"\n`,{flag:'wx'});
  await writeFile(new URL('.local/ACESSO-ADMIN.txt',root),`TV Signage — Administração\nUtilizador: admin\nPalavra-passe: ${password}\nLocal: http://localhost:8787/admin.html\nCloudflare: https://tv.gpintoforex.workers.dev/admin.html\nO acesso online só fica ativo após configurar o segredo e publicar.\n`);
  console.log('Credenciais guardadas em '+fileURLToPath(new URL('.local/ACESSO-ADMIN.txt',root)));
}
