# Leituras do feed no Firestore (card #82)

Cota gratuita: 50 mil leituras por dia. O feed é a rota mais chamada, então o custo por pedido importa.

## Antes e depois
| | Antes | Depois |
|---|---|---|
| Editais | todos (`E`) | só os dos melhores scores da empresa (até 200) |
| Scores | todos os da empresa (`S`) | os 200 de maior nota |
| `totalIngeridos` | contado sobre os editais lidos | `count()` agregado (1 leitura a cada mil entradas, mínimo 1) |
| **Leituras por pedido** | `E + S` | **no máximo 401** |

Exemplo: com `E = 500` e `S = 500`, antes eram 1.000 leituras por pedido. Agora são no máximo 401. Com 50 mil leituras por dia, o teto passa de 50 pedidos de feed por dia para cerca de 124. O limite agora não depende de a base crescer.

## Como está garantido
- Teste de unidade (`tests/unit/feed.test.ts`, "Card #82, parte 2"): com 1.000 scores o feed lê 200 scores e 200 editais; com 100 ou 5.000 scores o custo não passa de 400 documentos.
- `tests/unit/firestore-feed.test.ts` confere a forma das consultas (filtro da empresa, `orderBy`, `limit(200)`, `getAll`, `count()`).

## Medição real (a preencher, emulador no ar)
1. `docker compose up` e `npm run seed` (em `server`).
2. Abra a interface do emulador do Firestore (porta 4000) e anote as leituras antes e depois de um `GET /v1/feed`.
3. Rode o k6 (`k6/carga.js`) e confira se o p95 do feed continua em até 800 ms (RNF03).

| Medição | Resultado |
|---|---|
| Leituras de 1 `GET /v1/feed` (seed) | _preencher_ |
| p95 do feed no k6 (meta ≤ 800 ms) | _preencher_ |
