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
