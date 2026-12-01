# Deploy na Shard Cloud (aplicação buildada)

Guia para publicar o **projeto já buildado** (modo 2): você roda `npm run build` localmente, empacota o resultado e sobe para a [Shard Cloud](https://shardcloud.app). Lá, a plataforma instala as dependências de runtime e inicia o processo.

> **Por que não subir `node_modules`:** o `better-sqlite3` é um módulo nativo. O binário compilado no Windows não carrega no Linux da plataforma. O `npm install` no servidor baixa o pré-compilado correto (amd64/arm64). Por isso o pacote leva apenas código JavaScript buildado + `package.json`.

## O que vai no pacote

| Item                         | Motivo                                        |
| ---------------------------- | --------------------------------------------- |
| `.shardcloud`                | Configuração obrigatória da plataforma        |
| `package.json`               | Plataforma instala as dependências a partir dele |
| `dist/`                      | API buildada (`tsc`) — autocontida, migrations inclusas |
| `web/dist/`                  | Frontend buildado (Vite), servido pelo Fastify |

**Exclusões obrigatórias:** `node_modules/`, `package-lock.json` (exigência da plataforma), `.env` (nunca suba credenciais), `storage/` (dados locais de desenvolvimento — não devem sobrescrever nada no servidor), `src/`, `web/src/`, `test/`, `.git/`.

## 1. Arquivo `.shardcloud` na raiz

```bash
DISPLAY_NAME=WhatsApp Scheduler
DESCRIPTION=Agendador de mensagens para grupos do WhatsApp
LANGUAGE=node
CUSTOM_COMMAND=npm install --omit=dev && npm start
MEMORY=512
VERSION=LATEST
SUBDOMAIN=whatsappscheduler
```

- `LANGUAGE` + `CUSTOM_COMMAND`: com os dois definidos, o `MAIN` é ignorado pela plataforma.
- `npm install --omit=dev`: em produção buildado só as `dependencies` importam (`tsc`, `vite`, `tsx` são dev).
- `MEMORY=512`: sem build na nuvem, 512 MB bastam (Baileys + Fastify ≈ 300 MB). Se as métricas do painel mostrarem picos, aumente.
- `VERSION=LATEST`: o projeto exige Node >= 22. Confirme no painel a versão que o `recommended` aponta antes de trocar.
- `SUBDOMAIN`: **apenas letras e números** (hífen não é aceito). A app fica em `https://whatsappscheduler.shardweb.app` — HTTPS grátis, requisito do Basic Auth.

## 2. Build e empacotamento (PowerShell)

```powershell
# 1. Build da API + frontend
npm run build

# 2. Staging apenas com o que a plataforma precisa
$stage = "$env:TEMP\shard-deploy"
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item $stage -ItemType Directory | Out-Null
Copy-Item -Recurse -Force dist, web\dist, package.json, .shardcloud $stage

# 3. ZIP com os arquivos na raiz do arquivo
Compress-Archive -Path "$stage\*" -DestinationPath shard-deploy.zip -Force
```

> Se o deploy falhar com erro do tipo "MAIN/entry not found", o ZIP aninhou uma pasta a mais: use `-Path "$stage\*"` (e não a pasta `$stage`) para os arquivos ficarem na raiz.

## 3. Upload e configuração no painel

1. **Dashboard → New app** e envie o `shard-deploy.zip`.
2. Nas **variáveis de ambiente** da app, cadastre a lista da seção abaixo (não colocá-las no ZIP).
3. Faça o deploy e acompanhe os **logs**: o expected é o Pino indicando a API na porta 80.
4. Abra `https://<subdomain>.shardweb.app/api/health` — deve responder sem auth (rota pública).

## 4. Variáveis de ambiente

### Obrigatórias (o processo não sobe sem elas)

| Variável         | Valor       | Descrição                                                                 |
| ---------------- | ----------- | ------------------------------------------------------------------------- |
| `NODE_ENV`       | `production`| Modo de produção                                                          |
| `PORT`           | `80`        | **Exigência da Shard Cloud.** O default do app (3000) faz o health falhar |
| `BASIC_AUTH_USER`| seu login   | Usuário do Basic Auth (API, frontend e Swagger)                           |
| `BASIC_AUTH_PASS`| senha forte | Mínimo 8 caracteres; não pode ser `troque-esta-senha`                     |

### Recomendadas (caminhos absolutos no disco persistente)

O disco persistente da plataforma é `/app`. Fixar caminhos absolutos evita surpresa se o diretório de trabalho do processo não for `/app`:

| Variável         | Valor                            | Conteúdo                      |
| ---------------- | -------------------------------- | ----------------------------- |
| `DATABASE_PATH`  | `/app/storage/db/database.sqlite`| SQLite (mensagens, agendamentos, histórico) |
| `MEDIA_PATH`     | `/app/storage/media`             | Imagens e áudios enviados     |
| `AUTH_PATH`      | `/app/storage/auth`              | Sessão Baileys (QR escaneado) |
| `WEB_DIST_PATH`  | `/app/web/dist`                  | Build do frontend             |

### Opcionais (defaults já adequados)

| Variável                  | Default           | Descrição                                          |
| ------------------------- | ----------------- | -------------------------------------------------- |
| `TIMEZONE`                | `America/Bahia`   | Timezone IANA dos agendamentos                     |
| `LOG_LEVEL`               | `info`            | Nível do Pino                                      |
| `WHATSAPP_LOG_LEVEL`      | `warn`            | Nível dos logs do Baileys                          |
| `RATE_LIMIT_MAX`          | `300`             | Requisições por minuto por IP                      |
| `MAX_UPLOAD_MB`           | `16`              | Limite de upload por arquivo                       |
| `SCHEDULER_TICK_SECONDS`  | `30`              | Intervalo do loop do scheduler                     |
| `SCHEDULER_CATCHUP_MINUTES`| `60`             | Janela de recuperação após downtime                |
| `SCHEDULER_MAX_ATTEMPTS`  | `3`               | Tentativas para falhas seguras                     |
| `SCHEDULER_RETRY_DELAYS_SECONDS` | `60,300,900,1800,3600` | Delays entre tentativas (segundos)         |
| `NOTIFY_WEBHOOK_URL`      | —                 | Webhook avisado quando o WhatsApp desconecta        |
| `NOTIFY_WEBHOOK_TOKEN`    | —                 | Token `Bearer` do webhook (opcional)               |
| `NOTIFY_TELEGRAM_BOT_TOKEN` | —               | Bot Telegram (ativado junto com o chat id)         |
| `NOTIFY_TELEGRAM_CHAT_ID` | —                 | Chat id do Telegram (ativado junto com o token)    |
| `PUBLIC_URL`              | —                 | URL pública para o Swagger, ex.: `https://whatsappscheduler.shardweb.app` |

> `HOST` não precisa ser definido: o default `0.0.0.0` é o correto para a plataforma. As variáveis do painel têm prioridade sobre qualquer `.env` — o `dotenv` não sobrescreve o que já existe no processo.

## 5. Primeiro boot

1. Acesse `https://<subdomain>.shardweb.app` e faça login com o Basic Auth.
2. Em **Configurações**, escaneie o QR Code com o número dedicado.
3. Confirme em `/api/whatsapp/status` que a conexão está ativa.
4. A sessão (QR) fica em `/app/storage/auth` e **persiste entre reinícios** — só escaneie de novo se o celular remover a sessão (`logged_out`).

### Notificação de desconexão

O health check da Shard Cloud só detecta processo cair ou estourar recurso; ele **não** percebe o WhatsApp desconectado (`/api/health` responde `ok` enquanto o banco estiver íntegro). Para ser avisado:

- Configure `NOTIFY_WEBHOOK_URL` (n8n, Make, Slack, Discord) e/ou `NOTIFY_TELEGRAM_BOT_TOKEN` + `NOTIFY_TELEGRAM_CHAT_ID`. O app envia um alerta nas transições `connected`, `logged_out` e `error`.
- Opcionalmente, use um monitor externo (Better Stack, Healthchecks.io) apontando para `GET /api/whatsapp/status` com Basic Auth e checagem de corpo `state != connected`.
- Os alertas de recurso da plataforma (e-mail/Discord) cobrem RAM/CPU/rede, não o estado do WhatsApp.

## 6. Redeploy

A cada nova versão: `npm run build` → recriar o ZIP → reenviar pelo painel (ou conectar o repositório no GitHub para deploy por push — nesse caso o `CUSTOM_COMMAND` precisa incluir o build: `npm install && npm run build && npm start`).

- Antes de reenviar, **faça backup** de `/app/storage` (db + auth + media) pelo painel/terminal da plataforma. Um redeploy pode ou não preservar o disco, e perder `auth` = escanear novo QR.
- Nunca rode **duas instâncias** apontando para o mesmo `AUTH_PATH`/SQLite: há uma única sessão WhatsApp e um único dispatcher — mensagens podem sair duplicadas.

## 7. Problemas comuns

| Sintoma                                  | Causa provável / solução                                              |
| ---------------------------------------- | --------------------------------------------------------------------- |
| Health 502 / app não responde            | `PORT` não é `80`, ou o processo caiu antes do listen — veja os logs  |
| `Invalid environment variables` no boot  | Faltou `BASIC_AUTH_USER`/`BASIC_AUTH_PASS` (ou senha curta)           |
| `MODULE_NOT_FOUND` no `better-sqlite3`   | Binário nativo de Windows no pacote — remova `node_modules` do ZIP    |
| Deploy reclama de entrada/Main           | ZIP com pasta aninhada; recompacte com os arquivos na raiz            |
| QR pedido novamente após redeploy        | Disco não preservou `/app/storage/auth`; restaure o backup ou escaneie|
| Mensagens duplicadas                     | Mais de uma instância rodando — reduza para 1                         |
