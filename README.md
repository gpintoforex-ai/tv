# TV Signage Web App

App web para TV com rotação automática de vídeos/flyers, painel de gestão, upload e agendamento por horários.

## Cloudflare Workers + R2

O Worker `tv` serve os ficheiros públicos de `dist/`. O bucket privado `tv-signage`,
ligado como `TV_STORAGE`, guarda a playlist e os uploads. Os conteúdos iniciais de
`config/playlist.json` e `assets/` são incluídos na publicação. A playlist local
existente não é alterada pela migração. A primeira gravação no painel passa a usar R2.

### Desenvolvimento Cloudflare

```powershell
cd "C:\Projetos\TV - cloudflare"
npm install
node scripts/setup-local-admin.mjs
npm run dev
```

- TV: `http://localhost:8787/`
- Gestão: `http://localhost:8787/admin.html`
- Utilizador: `admin`
- Palavra-passe local: `.local/ACESSO-ADMIN.txt` (não publicar nem incluir no Git).

O Wrangler usa armazenamento R2 simulado em `.wrangler/` durante o desenvolvimento.
O servidor Python continua disponível na porta 8080 através de `python server.py --port 8080`.

### Primeira publicação

1. Executar `npx wrangler login` e autorizar na conta que contém `tv.gpintoforex.workers.dev`.
2. Criar o bucket com `npx wrangler r2 bucket create tv-signage`, se ainda não existir.
3. Configurar o segredo com `npx wrangler secret put ADMIN_PASSWORD` e introduzir a
   palavra-passe de administração. Usar o valor local se se pretender o mesmo acesso.
   Nunca colocar a palavra-passe em `wrangler.jsonc`, JavaScript público ou argumentos da linha de comandos.
4. Executar `npm test` e `npm run build`.
5. Publicar com `npm run deploy`. A configuração aponta para o Worker existente `tv`.
6. Verificar a TV, acesso à gestão, carregamento da playlist e leitura dos ficheiros.

O R2 deve estar ativo na conta. Se o Cloudflare solicitar adesão ou faturação,
essa ativação é feita pelo titular da conta. O bucket não necessita de acesso público.

### Verificação

```powershell
npm test
# Com npm run dev em execução, testar apenas o armazenamento local:
node scripts/smoke-local.mjs
# Preparar a publicação sem a enviar:
npm run build
npx wrangler deploy --dry-run
```

O player e a leitura da playlist são públicos. O painel e as operações de escrita
usam autenticação HTTP Basic com o segredo `ADMIN_PASSWORD`. Se o segredo não estiver
configurado, a administração fica indisponível. Os uploads têm limite de 20 MB,
chaves únicas e suporte de Range/HEAD para reprodução de vídeo. A lista de ficheiros
públicos é explícita no script de build, impedindo a publicação do repositório e dos segredos.

As funções Netlify foram mantidas para compatibilidade; não são usadas no Cloudflare.

### Google Drive

O painel inclui **Escolher do Google Drive**: autoriza a conta, seleciona um ou vários
ficheiros e copia-os para R2. Depois deve clicar em **Guardar playlist**. A TV usa as
cópias e continua a reproduzi-las sem sessão Google. Não existe sincronização automática
de pastas, alterações ou eliminações no Drive. Os ficheiros selecionados ficam acessíveis
através dos endereços de reprodução da TV; os originais não precisam de ser públicos.

Antes da primeira utilização, abrir **Configurar ligação ao Google Drive** no painel:

1. Criar ou escolher um projeto no Google Cloud e ativar **Google Drive API** e **Google Picker API**.
2. Configurar o consentimento OAuth; em modo de teste, adicionar a conta Google que vai escolher os ficheiros.
3. Criar um cliente OAuth **Aplicação Web**, com origem JavaScript autorizada
   `https://tv.gpintoforex.workers.dev`. Para desenvolvimento, adicionar também `http://localhost:8787`.
4. Criar uma chave de API restrita ao **Google Picker API**, com restrições de Websites para
   `https://tv.gpintoforex.workers.dev/*` e `https://docs.google.com/*`.
5. Introduzir no painel o Client ID, a chave de API e o número do mesmo projeto Google Cloud.
   Não é necessário Client Secret, refresh token, conta de serviço ou tornar as pastas públicas.

A configuração é guardada separadamente em `integrations/google-drive.json`, no bucket
privado, acessível apenas pelos endpoints autenticados `/api/drive/config`.
O Google Picker usa `drive.file`, que permite escolher ficheiros específicos. A aplicação
só faz pedidos de leitura ao Google. O token temporário é enviado por HTTPS durante a
importação e não é persistido em R2, na playlist, no código público ou no localStorage.
Não colocar credenciais Google no GitHub.

Importação: JPG, PNG, GIF, WebP, AVIF, MP4, WebM, MOV, M4V e OGV, até **500 MB** por
ficheiro, através de streaming para R2. Os codecs dos vídeos têm de ser suportados pelo
navegador da TV; a aplicação não faz conversão de vídeo. O limite do upload manual continua
a ser 20 MB. Cada ficheiro da seleção é importado separadamente, e os resultados indicam
falhas de permissões, tamanhos e sessões expiradas sem descartar os ficheiros já importados.

Referências: [Google Picker](https://developers.google.com/workspace/drive/picker/guides/web-picker),
[âmbito drive.file](https://developers.google.com/workspace/drive/api/guides/api-specific-auth),
[download autorizado](https://developers.google.com/workspace/drive/api/guides/manage-downloads).

## Estrutura

- `index.html` (modo TV)
- `admin.html` (painel de administração)
- `styles.css`
- `app.js` (player TV)
- `admin.js` (gestão da playlist)
- `server.py` (servidor local + API)
- `config/playlist.json`
- `assets/media/` (vídeos)
- `assets/flyers/` (imagens)

## Arranque

```powershell
cd C:\Projetos\TV
python server.py --port 8080
```

Abre:
- `http://localhost:8080/` para reprodução na TV
- `http://localhost:8080/admin.html` para gerir conteúdos

## Fluxo recomendado

1. No painel admin, define a orientação do ecrã (Horizontal/Vertical) e, se quiseres, ativa o relógio no ecrã (hora e data, canto superior direito).
2. Adiciona itens por `src` manual ou por upload de ficheiro.
3. Define (opcionalmente) duração de imagens e horário/dias ativos.
4. Ordena os itens com `↑` e `↓`.
5. Clica em `Guardar playlist`.
6. No ecrã TV, carrega `R` para recarregar playlist (ou atualiza a página).

## Modo vertical (portrait)

- Preferencialmente, configurar no `admin.html` em "Configuração do ecrã".
- Também podes forçar por URL:
  - `http://localhost:8080/?orientation=portrait`
  - `http://localhost:8080/?orientation=landscape`
- Alternar horizontal/vertical no modo TV:
  - tecla `O`

## Agendamento

Cada item pode ter agendamento opcional:

```json
{
  "type": "image",
  "src": "./assets/flyers/flyer1.jpg",
  "duration": 10,
  "schedule": {
    "start": "09:00",
    "end": "18:30",
    "days": [1, 2, 3, 4, 5]
  }
}
```

- `days`: 0=Domingo ... 6=Sábado
- sem `schedule`: item ativo sempre
- horário que passa meia-noite é suportado (ex.: `22:00` até `02:00`)

## Atalhos (modo TV)

- `F`: fullscreen
- `N`: próximo item
- `Espaço`: pausa/retoma
- `R`: recarrega playlist
- `A`: abre painel admin
- `O`: alterna horizontal/vertical
