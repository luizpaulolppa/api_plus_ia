# Backend — Documentação do projeto

Este documento descreve a arquitetura, a estrutura de pastas e o funcionamento técnico do backend localizado neste repositório. Ele reflete o estado atual do código (TypeScript, Fastify, Drizzle ORM, PostgreSQL e integração com OpenAI).

---

## 1. Visão geral

O backend é uma API HTTP em **Node.js** com **Fastify 5**, persistência em **PostgreSQL** via **Drizzle ORM** e validação de entrada com **Zod**. O domínio principal exposto hoje é o **catálogo de veículos (`cars`)**, com cadastro de anúncios e **busca semântica em linguagem natural**, na qual um agente baseado em **OpenAI** traduz a pergunta do usuário em filtros estruturados e consulta o banco.

Padrão arquitetural: **camadas explícitas** dentro do módulo de domínio — rotas → controlador → serviço → repositório — com um serviço auxiliar dedicado à busca com IA.

---

## 2. Stack tecnológica

| Camada | Tecnologia |
|--------|------------|
| Runtime | Node.js (ES modules: `"type": "module"` no `package.json`) |
| Framework HTTP | Fastify 5 |
| CORS | `@fastify/cors` (origem liberada com `origin: true`) |
| ORM | Drizzle ORM (`drizzle-orm`) |
| Driver PostgreSQL | `pg` (Pool) |
| Migrações / CLI | `drizzle-kit` |
| Validação | Zod 4 |
| IA | OpenAI SDK (`openai`) — Chat Completions com *tool calling* |
| Execução em dev | `tsx` (watch em `src/server.ts`) |
| Linguagem | TypeScript 6, `module`/`moduleResolution`: **NodeNext** |

---

## 3. Estrutura de diretórios

```
backend/
├── drizzle.config.ts          # Configuração Drizzle Kit (PostgreSQL, saída de migrações)
├── package.json
├── tsconfig.json
├── src/
│   ├── server.ts              # Ponto de entrada: bootstrap, listen
│   ├── app.ts                 # Factory `buildApp()`: Fastify, plugins, rotas globais e módulos
│   ├── config/
│   │   └── env.ts             # Schema Zod das variáveis de ambiente + export `env`
│   ├── db/
│   │   ├── client.ts          # Pool pg + instância `drizzle()` com schema
│   │   ├── schemas/
│   │   │   ├── index.ts       # Re-export dos schemas Drizzle
│   │   │   └── cars.ts        # Tabela `cars` (Drizzle)
│   │   └── migrations/        # SQL gerado + meta (Drizzle Kit)
│   └── modules/
│       └── cars/
│           ├── cars.routes.ts       # Registro das rotas e composição DI manual
│           ├── cars.controller.ts   # Handlers HTTP + parse Zod do body
│           ├── cars.service.ts      # Orquestração: create + delegação da busca ao agente IA
│           ├── cars.repository.ts   # INSERT e SELECT dinâmico com filtros
│           ├── cars.schema.ts       # Schemas Zod de API + tipos inferidos (`SearchFilters`, etc.)
│           └── search/
│               ├── ai-search-agent.service.ts  # OpenAI + tool `buscar_carros` → filtros → repositório
│               └── search-query-builder.ts     # Montagem de `WHERE` (Drizzle `SQL`)
```

**Convenção de imports:** os arquivos fonte usam sufixo `.js` nos imports relativos (ex.: `./app.js`), compatível com **NodeNext** e resolução ESM em runtime.

---

## 4. Fluxo de inicialização

1. **`server.ts`** importa `buildApp` de `app.js` e `env` de `config/env.js`.
2. `env` é avaliado na carga do módulo `config/env.ts` (validação estrita); falha rápido se variáveis estiverem inválidas.
3. `buildApp()` cria a instância Fastify com logger habilitado, registra CORS, define a rota raiz `GET /` e registra `carsRoutes`.
4. O servidor faz `listen` em `HOST` e `PORT` vindos de `env`.

---

## 5. Configuração (`config/env.ts`)

Variáveis lidas de `process.env` e validadas com Zod:

| Variável | Descrição |
|----------|-----------|
| `NODE_ENV` | `"development"` ou `"production"` (default: `development`) |
| `PORT` | Porta HTTP (coercion para número; default `3000`) |
| `HOST` | Bind do servidor (default `"0.0.0.0"`) |
| `DATABASE_URL` | Connection string PostgreSQL (obrigatória, string não vazia) |
| `OPENAI_API_KEY` | Chave da API OpenAI (obrigatória) |
| `OPENAI_MODEL` | Identificador do modelo de chat (obrigatório; usado nas completions) |

**Segurança / SSL:** em `db/client.ts`, o `Pool` usa `ssl: { rejectUnauthorized: false }` apenas quando `NODE_ENV === "production"`; em desenvolvimento, SSL está desligado.

---

## 6. Camada de dados

### 6.1 Cliente (`db/client.ts`)

- **`Pool`** do `pg` com `connectionString: env.DATABASE_URL`, limites (`max: 10`, timeouts de idle e conexão).
- **`db`**: instância Drizzle ligada ao pool e ao objeto `schema` importado de `schemas/index.ts`, permitindo uso tipado das tabelas.

### 6.2 Schema Drizzle (`db/schemas/cars.ts`)

Tabela **`cars`** (PostgreSQL), colunas principais:

| Campo Drizzle | Coluna SQL | Tipo / observação |
|---------------|------------|-------------------|
| `id` | `id` | `uuid`, PK, `defaultRandom()` |
| `brand` | `brand` | `varchar(80)`, obrigatório |
| `model` | `model` | `varchar(120)`, obrigatório |
| `version` | `version` | `varchar(120)`, opcional |
| `year` | `year` | `integer`, obrigatório |
| `price` | `price` | `numeric(12,2)`, obrigatório |
| `fuel` | `fuel` | `varchar(30)`, opcional |
| `transmission` | `transmission` | `varchar(30)`, opcional |
| `mileage` | `mileage` | `integer`, opcional |
| `imageUrl` | `image_url` | `varchar(2048)`, opcional |
| `createdAt` | `created_at` | `timestamptz`, default `now()` |
| `updatedAt` | `updated_at` | `timestamptz`, default `now()` |

A migração inicial em `src/db/migrations/` materializa esse DDL (versão Drizzle Kit registrada no `_journal.json`).

### 6.3 Drizzle Kit (`drizzle.config.ts`)

- **Dialect:** PostgreSQL  
- **Schema entry:** `./src/db/schemas/index.ts`  
- **Output de migrações:** `./src/db/migrations`  

Scripts npm: `db:generate`, `db:migrate`, `db:studio`.

---

## 7. Módulo `cars`

### 7.1 Composição de dependências (`cars.routes.ts`)

Instâncias criadas **no próprio arquivo de rotas** (injeção manual, sem container IoC):

1. `CarsRepository`
2. `AiSearchAgentService(repository)`
3. `CarsService(repository, searchAgent)`
4. `CarsController(service)`

Rotas registradas no prefixo padrão do Fastify (sem prefixo adicional no plugin): ver seção [API](#9-api-http).

### 7.2 Controlador (`cars.controller.ts`)

- **`createCar`:** faz `createCarSchema.parse(request.body)` e chama `service.createCar`; responde **200** com o registro criado.
- **`searchCars`:** faz `searchRequestSchema.parse(request.body)` (campo `search`: string mínima 1 caractere) e chama `service.searchCars`; responde **200** com o resultado do agente.

Não há tratamento explícito de erros Zod/Fastify centralizado neste arquivo: exceções de parse podem propagar (comportamento padrão do Fastify + Zod).

### 7.3 Serviço (`cars.service.ts`)

- **`createCar`:** delega a `repository.createCar`.
- **`searchCars`:** repassa apenas `input.search` para `searchAgent.run()` — a lógica de NLP e filtros fica exclusivamente no `AiSearchAgentService`.

### 7.4 Repositório (`cars.repository.ts`)

- **`createCar`:**  
  - Insere na tabela `cars` com `price` serializado via `toFixed(2)` (alinha com tipo numérico no banco).  
  - `imageUrl` usa fallback `""` quando omitido.  
  - `.returning()` para devolver a linha inserida; lança erro genérico se não houver linha.  
  - Contém `console.log` de debug dos dados recebidos.

- **`searchFilterCars`:**  
  - Usa `buildSearchQueryParts` para obter um fragmento `where` opcional.  
  - Monta query **dinâmica** com `db.select().from(cars).$dynamic()` e aplica `.where()` se existir filtro.  
  - Ordenação: `orderBy(desc(cars.createdAt))` (mais recentes primeiro).  
  - Retorno: `{ items }` (lista de linhas).

### 7.5 Contratos de API e filtros (`cars.schema.ts`)

- **`createCarSchema`:** campos obrigatórios para cadastro completo (`brand`, `model`, `version`, `year`, `price`, `fuel`, `transmission`, `mileage`); `imageUrl` opcional (URL válida, máx. 2048 caracteres).
- **`searchRequestSchema`:** `{ search: string }`.
- **`filtersSchema`:** conjunto opcional de filtros alinhados ao domínio em inglês (`brand`, `model`, `version`, `year`, `yearMin`, `yearMax`, `mileageMin`, `mileageMax`) — usado após conversão a partir dos argumentos da tool em português no agente.

Tipos exportados: `CreateCarInput`, `SearchCarsRequestInput`, `SearchFilters`.

### 7.6 Construtor de consulta (`search/search-query-builder.ts`)

Função **`buildSearchQueryParts(filters)`**:

- Para texto: **`ilike`** com `%valor%` em `brand`, `model`, `version` (busca parcial case-insensitive).
- Para ano: igualdade em `year` ou faixas com **`gte`** / **`lte`** em `yearMin`/`yearMax`.
- Para quilometragem: **`gte`** / **`lte`** em `mileage` com `mileageMin`/`mileageMax`.
- Combina predicados com **`and(...)`** quando há vários; retorna `{}` se não houver filtros (consulta sem `WHERE`).

### 7.7 Agente de busca (`search/ai-search-agent.service.ts`)

Responsável por transformar uma **mensagem em linguagem natural** em filtros e executar a listagem:

1. Instancia **`OpenAI`** com `env.OPENAI_API_KEY`.
2. Chama **`chat.completions.create`** com:
   - `model: env.OPENAI_MODEL`
   - `temperature: 0`
   - Mensagens de sistema (instruções em português para chamar a tool uma vez e mapear critérios) + usuário (`userMessage`).
   - **Tool** nomeada `buscar_carros` com JSON Schema (parâmetros em português: `marca`, `nome`, `versao`, `ano`, `ano_min`, `ano_max`, `km_min`, `km_max`).
   - `tool_choice: "required"` — força o modelo a emitir uma chamada de ferramenta.
3. Localiza a *function call* `buscar_carros`, interpreta `function.arguments` como JSON e converte via **`toolJsonTofilters`** para o tipo **`SearchFilters`** (mapeamento português → inglês dos campos do repositório).
4. Chama **`repository.searchFilterCars({ filters })`**.
5. Retorna **`{ items, reply }`**, onde `reply` é uma frase curta gerada por **`naturalReply`** conforme a quantidade de resultados (0, 1 ou N).

Validação intermediária dos argumentos da tool: schema Zod **`toolArgsSchema`** espelhando os limites de ano e km.

---

## 8. Diagrama de fluxo (busca)

```mermaid
sequenceDiagram
    participant Client
    participant Controller
    participant Service
    participant AiAgent as AiSearchAgentService
    participant OpenAI
    participant Repo as CarsRepository
    participant DB as PostgreSQL

    Client->>Controller: POST /cars/search { search }
    Controller->>Service: searchCars(body)
    Service->>AiAgent: run(search)
    AiAgent->>OpenAI: chat.completions + tool buscar_carros
    OpenAI-->>AiAgent: tool_call arguments (JSON)
    AiAgent->>Repo: searchFilterCars(filters)
    Repo->>DB: SELECT ... WHERE ... ORDER BY created_at DESC
    DB-->>Repo: rows
    Repo-->>AiAgent: items
    AiAgent-->>Service: { items, reply }
    Service-->>Controller: mesmo objeto
    Controller-->>Client: 200 JSON
```

---

## 9. API HTTP

| Método | Caminho | Body (JSON) | Resposta (sucesso) |
|--------|---------|-------------|---------------------|
| `GET` | `/` | — | `{ "message": "Hello World" }` |
| `POST` | `/cars` | Objeto validado por `createCarSchema` | **200** — veículo criado (linha retornada pelo `RETURNING`) |
| `POST` | `/cars/search` | `{ "search": string }` | **200** — `{ items, reply }` conforme agente |

Não há prefixo global tipo `/api/v1` no código atual; as rotas são registradas na raiz da aplicação Fastify.

---

## 10. Scripts e build

| Script | Comando | Função |
|--------|---------|--------|
| Desenvolvimento | `npm run dev` | `tsx watch src/server.ts` |
| Build | `npm run build` | `tsc -p tsconfig.json` → saída em `dist/` |
| Migrações | `npm run db:generate` / `db:migrate` | Drizzle Kit |
| Studio | `npm run db:studio` | Drizzle Studio |

**TypeScript:** `rootDir` `./src`, `outDir` `./dist`, modo estrito, `verbatimModuleSyntax`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.

---

## 11. Observações sobre o estado atual do código

- **Logging:** há `console.log` em `CarsRepository.createCar` e `AiSearchAgentService.run` — útil para debug, mas podem ser substituídos ou removidos em produção conforme política de observabilidade.
- **Respostas HTTP:** cadastro e busca retornam **200**; não há uso de **201 Created** para `POST /cars` no código atual.
- **Extensibilidade:** novos módulos podem seguir o mesmo padrão (`*.routes.ts` exportando plugin, controller/service/repository) e ser registrados em `app.ts`.

---

## 12. Resumo da arquitetura

O backend organiza **configuração tipada**, **acesso ao banco via Drizzle + Pool**, e **features por módulo** com separação **HTTP / regras / persistência**. A **busca** combina **LLM com tool calling** para interpretar texto em português e um **query builder SQL** determinístico para garantir consultas previsíveis ao catálogo PostgreSQL.

Este arquivo (`project.md`) deve ser atualizado sempre que novos módulos, rotas, variáveis de ambiente ou mudanças estruturais forem introduzidos no repositório.
