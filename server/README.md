# Server (API do LicitaRadar)

API em Node.js + TypeScript + Fastify.

## Rodando

Na **raiz** do monorepo (não nesta pasta):

```bash
cp .env.example .env   # obrigatório na raiz (não commitar o .env)
docker compose up --build
```

Saúde da API: http://localhost:3333/healthz (e `/readyz`, que também checa o Firestore).

Usuários, editais e certidões locais não sobem com o Compose. Na raiz, com os containers no ar:

```bash
docker compose exec api npm run seed
```

Logins e o passo a passo: [`README.md`](../README.md) na raiz.

Não é necessário `npm install` na máquina para subir o ambiente — o Compose instala as deps na imagem. Detalhes: [`README.md`](../README.md) na raiz.

## Contrato da API
O contrato (OpenAPI 3.1, versão 0.3, Checkpoint 2) está em [`openapi.yaml`](./openapi.yaml).

- Validar (na raiz): `npx @redocly/cli lint server/openapi.yaml`
- Visualizar: cole o conteúdo em https://editor.swagger.io

Convenções: rotas de negócio sob `/v1`, autenticadas com Bearer (ID token do Firebase Auth); `/health`, `/healthz` e `/readyz` são públicos (sem dados de usuário); os dados são sempre da empresa do token; erros seguem o schema `Erro`.

Todo acesso a dados passa pela API: o navegador nunca lê nem escreve direto no Firestore (regras deny-all). O usuário se identifica pelos claims `empresaId` e `role` do ID token.

## Saúde (`/healthz` e `/readyz`)
Públicas, sem token e sem dados de usuário. Ficam fora do contrato OpenAPI do front, assim como `/health`.

| Rota | O que diz | Firestore ok | Firestore fora do ar (ou sem credencial) |
| ---- | --------- | ------------ | ---------------------------------------- |
| `GET /healthz` | a API está de pé; não depende de nada e não lê o Firestore | `200 {"status":"ok"}` | `200 {"status":"ok"}` |
| `GET /readyz` | a API está pronta: também consulta o Firestore | `200 {"status":"ready"}` | `503 {"status":"unavailable"}` (responde em até 3 s; o corpo nunca traz o motivo) |

No Render, `GET /healthz` também devolve o SHA do deploy: `200 {"status":"ok","commit":"<sha>"}`. A variável é `RENDER_GIT_COMMIT`, definida pela plataforma. No Compose ela não existe, então o `commit` fica de fora. Um valor que não seja um SHA de 7 a 40 caracteres hex também fica de fora.

Custo: `/healthz` não lê nada; `/readyz` lê no máximo 1 documento de `editais` por chamada (um monitor a cada 5 min dá ~288 leituras por dia, bem abaixo da cota gratuita do Firestore).

Para verificar na sua máquina (com o Compose no ar). Com o emulador parado, o `/readyz` passa a dar 503 e o `/healthz` continua 200:

```bash
curl -i http://localhost:3333/healthz
curl -i http://localhost:3333/readyz
docker compose stop firebase    # derruba só o Firestore
curl -i http://localhost:3333/healthz   # segue 200
curl -i http://localhost:3333/readyz    # 503
docker compose start firebase
```

Na hospedagem (Render): o *Health Check Path* é `/healthz`. Use o `/readyz` só para monitorar (UptimeRobot), não como health check da plataforma: se o Firestore cair, o Render poderia reiniciar uma API que não tem defeito. O workflow `Smoke test` (`scripts/smoke-test.sh`), depois do `Deploy` na `main`, espera até 10 minutos o `/healthz` devolver o SHA daquele commit. Sem SHA (teste manual), ele só confere HTTP 200.

Testes: `tests/unit/ingestao.test.ts` (as rotas, com a dependência simulada) e `tests/unit/prontidao.test.ts` (o `verificarFirestore`: resposta, falha, timeout de 3 s e credencial inválida).

## Detalhe do edital (`GET /v1/editais/{editalId}`)

Lê o edital (`editais/{id}`) e o score da empresa do token (`scores/{empresaId}_{editalId}`): no máximo 2 leituras por abertura, nunca a coleção.

- O `id` é o mesmo do feed (número de controle do PNCP com `/` trocado por `-`, como a ingestão grava). O `/` original, codificado na URL (`%2F`), também funciona: o servidor aplica a mesma troca antes de ler.
- `404` (`NAO_ENCONTRADO`) se o edital não existe **ou** se a empresa não tem score para ele (descartado pelo perfil, ou removido pela ingestão por encerrado). O score de outra empresa nunca aparece.
- `linkPncp` é montado do número de controle (`https://pncp.gov.br/app/editais/{cnpj}/{ano}/{sequencial}`) e some se o id não tem esse formato.
- Sem token: `401`. Sem empresa configurada: `403`. Testes: `tests/unit/edital-detalhe.test.ts` e `tests/integration/edital-detalhe-firestore.test.ts`.

## Ingestão do PNCP
O workflow `.github/workflows/ingestao-pncp.yml` dispara a ingestão todo dia. A rota é **interna** (fora do contrato do front) e **não usa token do Firebase**: exige `Authorization: Bearer <INGEST_JOB_TOKEN>`, comparado em tempo constante. Sem `INGEST_JOB_TOKEN` no servidor, a rota recusa tudo (401). O token do job não abre nenhuma outra rota, e o token de usuário não abre esta.

A ingestão roda em **segundo plano** (ver "Execução em segundo plano" abaixo): `POST /jobs/ingestao-pncp` começa a coleta e responde na hora (`202`, ou `409` se já houver uma rodando), e `GET /jobs/ingestao-pncp` devolve o estado (`em_andamento`, `concluida` com o resumo, ou `falhou`). O workflow primeiro acorda a API em `/healthz` (o plano free do Render hiberna), dispara, e consulta o status até terminar.

O que a ingestão faz, nesta ordem:
1. **Busca nacional (padrão).** Consulta `GET /v1/contratacoes/proposta` do PNCP (propostas em aberto), uma consulta por modalidade (pregão eletrônico 6, concorrência 4 e 5, dispensa 8), 50 por página, até `PNCP_MAX_PAGINAS` páginas por consulta, com uma pausa de `PNCP_INTERVALO_MS` entre as requisições (o PNCP responde 429 depois de uma rajada de ~15 chamadas e não informa o limite). Repete em 429/5xx (respeitando `Retry-After`, com espera crescente) e não repete em 400/422. Se uma consulta falha, as outras seguem e a falha aparece em `falhasPncp` (`modalidade 6: HTTP 500`); se todas falham, a execução termina com `situacao: falhou` (visível no `GET` de status). **A busca é nacional de propósito**: o recálculo ao salvar o perfil (US08) usa os editais que já estão na base, e uma empresa nova (ou uma UF nova no perfil) precisa já encontrá-los. Os perfis são lidos antes só para calcular os scores. **Busca por perfil (desligada):** com `INGEST_BUSCA_POR_PERFIL=true` o PNCP é consultado só com a união das UFs e modalidades dos perfis (uma consulta por modalidade e por UF, parâmetro `uf`; perfil sem UF = nacional) e passa a valer a janela de prazo (passo 3). Só ligue depois de o feed avisar a empresa quando a UF é nova.
2. Converte cada contratação em `Edital` (`src/ingestao/pncp.ts`). Ficam de fora, e são contadas em `ignoradas`: modalidade que o perfil não filtra, sem prazo de proposta, proposta já encerrada, sem UF, registro inválido. Valor 0 ou ausente vira `null` (orçamento sigiloso). O segmento fica `null`, porque essa consulta não informa o segmento.
3. **Janela de prazo** (só com a busca por perfil ligada): edital que vence antes do prazo mínimo de todos os perfis (o menor `prazoMinimoDiasUteis`, padrão 3 dias úteis) não serve a nenhuma empresa e não é gravado (`foraDaJanela`). O PNCP não filtra pelo início do prazo; o fim da janela continua `PNCP_DIAS_A_FRENTE`.
4. **Teto por execução** (`INGEST_MAX_EDITAIS`, padrão 500): ficam primeiro os editais que servem a alguma empresa e, entre eles, os mais recentes. O que passa do teto fica de fora desta rodada (`descartadosPeloTeto`).
5. **Compara antes de gravar.** Lê só os editais e scores do lote (`getAll`, nunca a coleção inteira) e escreve só o que é novo ou mudou (`editais/{id}`, id = número de controle do PNCP sem `/`; `scores/{empresaId}_{editalId}`). Só remove o score que existe e que passou a ser descartado. Rodar de novo com os mesmos dados não escreve nada.

O `resultado` (no `GET` de status quando `concluida`) traz o resumo: `recebidas`, `ignoradas`, `foraDaJanela`, `descartadosPeloTeto`, `falhasPncp`, `busca` (UFs e modalidades pedidas; `null` na busca nacional), `ondeParou` (ver abaixo), `empresas`, e, para editais e scores, `...Lidos`, `...Gravados`, `...SemMudanca` (scores também `scoresRemovidos`), mais `leituras` e `escritas` (documentos do Firestore nesta execução).

### Execução em segundo plano
A coleta leva minutos (pausa entre páginas, retry com espera crescente). Se a rota a rodasse **síncrona**, a requisição ficaria aberta esse tempo todo e, num host que hiberna e tem timeout de gateway (Render free), o cold start ou o tempo de coleta viravam **502** no proxy - e o workflow abria uma issue de falha mesmo quando a coleta teria terminado bem.
- `POST /jobs/ingestao-pncp` dispara em segundo plano e responde na hora: `202` (começou) ou `409` (já havia uma em andamento; o disparo é **único por instância**).
- `GET /jobs/ingestao-pncp` devolve `{ situacao, iniciadoEm, concluidoEm?, resultado?, erro? }`. `situacao`: `em_andamento`, `concluida` (com `resultado`), `falhou` (com `erro` genérico; o detalhe real vai só para o log, nunca no corpo) ou `nunca_executada`.
- O estado fica **em memória** (`src/ingestao/execucao.ts`), como convém à instância única do plano free - sem custo de Firestore. O polling do workflow mantém a instância acordada enquanto a coleta roda.
- Rede de segurança: uma execução `em_andamento` por mais de 20 min (processo caiu/travou) é reportada como `falhou`, e um novo disparo é aceito. A folga sobre o teto de consulta do workflow (~15 min) é de propósito, para os dois não sinalizarem falha no mesmo instante. (Follow-up possível, se um dia houver mais de uma instância: registrar a última execução no Firestore para status durável e lock entre instâncias.)

### Onde a ingestão parou (retomada)
O teto `PNCP_MAX_PAGINAS` limita cada execução, mas não perde o resto: a execução seguinte **continua da página em que a anterior parou**, em vez de recomeçar sempre da página 1.
- O cursor de cada consulta (modalidade × UF) fica num único documento, `ingestao/estado` (`src/ingestao/estado.ts`): próxima página, total de páginas e se a consulta terminou. Custo: **+1 leitura e +1 escrita por execução**.
- Falha na página 3: as páginas 1 e 2 já lidas seguem para a gravação, o cursor fica na 3 e a falha aparece em `falhasPncp`. A próxima execução começa na 3.
- Consulta que terminou não é lida de novo enquanto outra do mesmo ciclo não terminar. Quando **todas** terminam, o ciclo acaba e a execução seguinte recomeça da página 1, com a `dataFinal` do dia.
- Durante um ciclo a `dataFinal` fica a mesma (a paginação do PNCP não anda). Ciclo com mais de 7 dias, ou documento de estado mal formado, recomeça da página 1. Consulta nova (um perfil passou a pedir outra UF) começa na página 1.
- O cursor só é gravado **depois** de editais e scores: se a gravação falhar, a próxima execução lê as mesmas páginas (a gravação é idempotente, nada duplica). O documento só é escrito por esta rota (as regras do Firestore negam o acesso direto).
- `ondeParou` no resumo: `retomou` (continuou um ciclo ou começou um novo) e, por consulta, `ultimaPagina`, `totalPaginas` e `situacao` (`em_andamento` ou `concluida`). Fonte `fixtures` não pagina, então vem `null`.
- Para recomeçar à força, apague o documento `ingestao/estado`.

### Variáveis de ambiente
| Variável | Para quê | Padrão |
|---|---|---|
| `INGEST_JOB_TOKEN` | token do job (segredo; use 32+ caracteres aleatórios) | sem ele a rota recusa tudo |
| `INGEST_FONTE` | `pncp` (API real) ou `fixtures` (demonstração, sem internet) | `pncp` |
| `INGEST_PERMITIR_FIXTURES` | `true` para usar fixtures fora do emulador (demo em ambiente real) | não definido |
| `PNCP_DIAS_A_FRENTE` | `dataFinal` da consulta = hoje + N dias | 30 |
| `PNCP_MAX_PAGINAS` | teto de páginas por consulta **em cada execução** (o que sobra fica para a próxima) | 3 |
| `PNCP_INTERVALO_MS` | pausa entre requisições ao PNCP (limite de taxa) | 5000 |
| `INGEST_BUSCA_POR_PERFIL` | `true` liga a busca por perfil e a janela de prazo (ver passo 1) | desligada (busca nacional) |
| `INGEST_MAX_EDITAIS` | teto de editais por execução (inteiro maior que zero) | 500 |
| `CORS_ORIGENS` | origens do front aceitas pelo CORS, separadas por vírgula (em produção, o domínio do Firebase Hosting) | `http://localhost:5173` |
| `PNCP_BASE_URL` | base da API de consulta | `https://pncp.gov.br/api/consulta` |

### Cota do Firestore (20 mil escritas e 50 mil leituras por dia, plano gratuito)
Com `E` editais por execução e `C` empresas, uma execução faz no máximo `E × (1 + C)` escritas (cada edital e cada par empresa × edital é gravado ou removido, nunca os dois) e `C + E × (1 + C)` leituras. O pior caso é a primeira rodada; depois só mudanças são escritas. (O documento de retomada soma mais 1 leitura e 1 escrita por execução.) Com o padrão `E = 500` e uma execução por dia:

| Empresas (`C`) | Escritas no pior caso | Cabe em 20 mil/dia? |
|---|---|---|
| 5 | 3.000 | sim |
| 10 | 5.500 | sim |
| 29 | 15.000 | sim, com 25% de folga para o resto do app |
| 39 | 20.000 | no limite |

Passando de ~29 empresas, reduza `INGEST_MAX_EDITAIS` para `15000 ÷ (1 + C)`. O resumo da execução traz `leituras` e `escritas` para conferir.

### Rodando local (emulador no ar)
```
npm run ingest -- --fonte=fixtures   # dados de demonstração, sem internet
npm run ingest                       # PNCP real
```
Precisa de empresas com perfil no Firestore (`npm run seed`). Rode o comando duas vezes: na segunda, `escritas` vem `0` (nada mudou).
No Windows/PowerShell, defina antes `$env:FIRESTORE_EMULATOR_HOST="127.0.0.1:8080"` e `$env:FIREBASE_AUTH_EMULATOR_HOST="127.0.0.1:9099"`. Sem emulador, o comando recusa gravar (para não sujar o Firestore real por engano).

### Ativação em produção (Semana 5)
1. Secrets do repositório: `API_BASE_URL` e `INGEST_JOB_TOKEN` (o mesmo valor configurado na API).
2. Variável de repositório `ENABLE_PNCP_INGEST=true`.
3. Na API hospedada: `INGEST_JOB_TOKEN`, `FIREBASE_SERVICE_ACCOUNT_JSON`/credenciais do Admin SDK e `GCLOUD_PROJECT`.
4. Teste manual: *Actions → Ingestão PNCP → Run workflow*. A resposta traz o resumo (recebidas, editais gravados, ignoradas, scores).

## Certidões: envio e armazenamento dos arquivos (US14 e US15)

`POST /v1/certidoes` (multipart: `nome`, `arquivo`, `validade`) cria a certidão e `PUT /v1/certidoes/{id}/renovacao` troca o arquivo e a validade. Só o `decisor`; a empresa vem só do token. O arquivo é conferido pelo conteúdo (PDF, JPG ou PNG, até 5 MB) e guardado **primeiro**; o registro no Firestore vem depois. Se o armazenamento falha, nada é gravado e a resposta é `502`.

A chave do arquivo é `certidoes/{empresaId}/{certidaoId}/{timestamp}.{ext}`. Os logs não trazem nome de arquivo, nome da certidão, empresa nem chave.

| Variável | Para quê | Padrão |
|---|---|---|
| `SUPABASE_URL` | liga o armazenamento no Supabase Storage (ex.: `https://abc.supabase.co`). Sem ela, os arquivos ficam em disco local (`ARQUIVOS_DIR`, padrão `./.arquivos`) | (vazio) |
| `SUPABASE_SERVICE_ROLE_KEY` | chave de serviço, **só no servidor** (secret do Render). Obrigatória se `SUPABASE_URL` existe; sem ela o servidor não sobe. O nome antigo `SUPABASE_SERVICE_KEY` ainda é lido | (vazio) |
| `SUPABASE_BUCKET` | nome do bucket, que deve ser **privado** | `certidoes` |

O disco do Render gratuito é apagado quando o serviço dorme ou reinicia: em produção, sem `SUPABASE_URL`, o servidor avisa no log e as certidões enviadas somem. O navegador nunca fala com o Supabase nem recebe a chave. Local e no CI continua o disco, sem nada a configurar. Testes: `tests/unit/certidoes-nova.test.ts` e `tests/unit/armazenamento-supabase.test.ts`.

O plano Free do Supabase pausa o projeto depois de uma semana sem uso. O workflow `Supabase keepalive` lista o bucket a cada 3 dias (ADR-0014) e usa a variável `SUPABASE_URL` e o secret `SUPABASE_SERVICE_ROLE_KEY` do GitHub. Os valores não ficam no repositório.

## Exportação do Firestore (ADR-0005)

`npm run exportar -- arquivo.json` lê `empresas` (o perfil vai dentro do documento), `certidoes`, `acompanhamentos` e os usuários do Firebase Auth (uid, e-mail e claims). Editais e scores ficam de fora. A senha do usuário não entra no arquivo. Os PDF, JPG e PNG das certidões ficam no Supabase e também não entram neste backup: o JSON só guarda o registro da certidão. O log só imprime contagens, no formato `leiturasFirestore=N`.

No GitHub a conta é o secret `FIREBASE_SERVICE_ACCOUNT_BACKUP`, só de leitura: papéis **Cloud Datastore Viewer** e **Firebase Authentication Viewer**. Não é o `FIREBASE_SERVICE_ACCOUNT_JSON` do Render, que administra o projeto.

`npm run importar -- arquivo.json` regrava esse JSON. Sem `FIRESTORE_EMULATOR_HOST` e `FIREBASE_AUTH_EMULATOR_HOST` o comando para e não abre o projeto real. No GitHub, o workflow `Exportar Firestore` cifra o arquivo com `openssl` e a senha do secret `EXPORT_SENHA`, e guarda o `.enc` por 30 dias. O repositório é público: quem está logado no GitHub consegue baixar esse artefato. A senha precisa ser longa e aleatória (`openssl rand -base64 32`) e ficar guardada fora do GitHub, com pelo menos duas pessoas do time. Ela não entra no repositório.

## Feed: o que ele lê (card #82)
`GET /v1/feed` não varre mais a coleção de editais. Por pedido, o custo tem teto e não depende do tamanho da base:
1. Os **200 scores de maior nota** da empresa (`LIMITE_SCORES_DO_FEED`), em uma consulta ordenada por `nota` e `editalId` (índice composto `scores`: `empresaId`, `nota` decrescente, `editalId`, em `firestore.indexes.json`; o workflow de publicação do Firestore o cria).
2. Só os editais desses scores, com `getAll` (até 200 leituras).
3. `totalIngeridos` por **contagem agregada** (`count()`) dos editais com prazo aberto: não lê os documentos.

Leituras por pedido: no máximo 200 + 200 documentos, mais a contagem (cobrada como uma leitura a cada mil entradas contadas, no mínimo uma). Antes eram todos os editais mais todos os scores da empresa.
Consequências a saber: filtros e paginação valem **dentro desses 200** (`total` conta até 200); score de edital já encerrado ocupa uma vaga do topo até a limpeza da ingestão removê-lo. Medição e conta em `docs/operacao/feed-leituras.md`.

## Acompanhamentos (Kanban, US20)
Código em `src/acompanhamento` (regras, rotas, repositório) e `src/infra/firestore-acompanhamentos.ts`. Valem para `decisor` e `analista`; a empresa vem só do token.

| Rota | O que faz | Respostas |
|---|---|---|
| `POST /v1/acompanhamentos` `{editalId}` | começa a acompanhar (etapa `interessado`) | 201 criado · 200 já existia (devolve o existente) · 404 edital · 400 |
| `GET /v1/acompanhamentos?etapa=&page=&pageSize=` | lista paginada | 200 `{itens,page,pageSize,total}` · 400 |
| `PATCH /v1/acompanhamentos/{id}` `{etapa, resultado?}` | muda de etapa | 200 · 400 · 403 outra empresa · 404 · 422 |
| `DELETE /v1/acompanhamentos/{id}` | remove (só em `interessado`/`preparando`) | 204 · 403 · 404 · 422 |

- **Etapas**: `interessado` → `preparando` → `enviado` → `resultado`. Uma por vez; a única volta é `preparando` → `interessado`. Qualquer outra transição (pular, voltar, repetir a etapa, mudar depois do resultado) é **422** `REGRA_DE_NEGOCIO`, sem alterar nada. `resultado` exige `venceu` ou `nao_venceu` (senão 400); nas outras etapas `resultado` é proibido.
- **Ordem**: pelo prazo do edital (mais próximo primeiro, empate pelo id). Os `encerrados` (prazo passado e proposta ainda não enviada) vão para o fim. Depois de `enviado`, o prazo vencido não pesa.
- **`destaque`**: prazo entre 0 e 3 dias de calendário no horário de Brasília. `diasRestantes` usa o mesmo cálculo das certidões.
- **Dados do edital** (título, órgão, UF, prazo) são copiados na criação; o acompanhamento não depende de ler `editais` na listagem.
- **Id**: hash de empresa + edital (opaco, não expõe a empresa). É ele que impede duplicar o acompanhamento, mesmo com duas chamadas ao mesmo tempo.
- **Custo (Firestore)**: a listagem lê só a página pedida. O `total` vem de `count()` (agregação, 1 leitura a cada 1.000 documentos indexados) e os documentos antes da página entram como `offset` (também cobrados). O repositório não tem método que leia a coleção inteira.

### Índices do Firestore
`firestore.indexes.json` (na raiz) declara 3 índices compostos de `acompanhamentos`: `(empresaId, prazoEm)`, `(empresaId, fase, prazoEm)` e `(empresaId, etapa, prazoEm)`. **O emulador não exige índices**, então a falta deles só aparece em produção (erro `FAILED_PRECONDITION`). O workflow `Deploy` publica este arquivo e o `firestore.rules` quando o CI da `main` fica verde. A construção de um índice novo leva alguns minutos.

### Rodando e testando
```
docker compose exec api npm run seed        # inclui 2 acompanhamentos da Empresa A (golden-A e golden-E)
npm run test:unit                           # regras e rotas, sem emulador
npm run test:int                            # Firestore real do emulador (a partir de server/, com o emulador no ar)
k6 run k6/carga.js                          # na raiz; mede também GET e PATCH de acompanhamentos
```
