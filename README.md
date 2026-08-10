# HackerNews ThreadForge

> **Transform fragmented Hacker News API responses into a production-ready analytical data product.**

## Why this project exists

The Hacker News Firebase API returns every story and comment as an individual JSON object. Each object knows only its immediate children. Reconstructing a full discussion thread — potentially thousands of nested comments — requires hundreds of recursive async requests, careful deduplication, and a schema designed to answer hierarchy queries efficiently.

This is not a Hacker News viewer. It is an **architecture-first project** that uses HN as a realistic, publicly available data source to demonstrate how a production engineering team would turn a fragmented external API into a reliable analytical data product.

## What it demonstrates

Every layer of the stack is exercised with intent:

| Discipline | Where it appears |
|---|---|
| Recursive algorithms | BFS tree traversal; closure table construction |
| Async programming | Concurrent HTTP fetch pool with bounded concurrency |
| Resilient ingestion | Retry + exponential backoff + idempotency + checksum dedup |
| Data engineering | Bronze → Silver → Gold medallion pipeline |
| Relational modelling | Normalised schema; adjacency list + closure table hybrid |
| Hierarchical query optimisation | Closure table indexed for O(1) subtree and ancestor lookups |
| API design | Semantic endpoints that return fully assembled structures |
| Frontend architecture | Virtualised recursive comment rendering; server/client state separation |
| Observability | Prometheus metrics; structured pino logging; Kubernetes-style health probes |

## Architecture — Bronze → Silver → Gold

```
HN Firebase API
      ↓  (recursive async fetch, retry, dedup)
  BRONZE  — raw JSON responses, immutable, append-only
      ↓  (typed parse, BFS sort, transactional upsert)
  SILVER  — normalised relational model + closure table hierarchy
      ↓  (pre-assembled responses, Redis caching)
   GOLD   — semantic REST APIs consumed by the React frontend
```

The frontend never reconstructs the hierarchy. The backend assembles; the frontend renders.

---

## Current implementation status

**Phase 1 — Complete**
- Monorepo npm workspaces scaffold with CI workflow
- Backend Fastify service with typed config, health, and status endpoints
- Bronze ingestion worker: recursive BFS async fetch with bounded concurrency, timeout, retry, exponential backoff + jitter, idempotency keys, and checksum-based deduplication
- PostgreSQL raw response sink wired to `raw_responses` table via idempotent `ON CONFLICT DO NOTHING`

**Phase 2 — Complete**
- Silver transform worker consuming the `hn-transform` BullMQ queue
- HN item parser: resolves story / comment / job types into strongly typed domain objects
- BFS comment sorter: ensures parent comments are always written before children
- Transactional upserts into `users`, `stories`, `comments` tables
- Closure table builder: builds full ancestry chain for every new comment using the standard two-query insert pattern
- Three PostgreSQL migrations: Bronze/Silver schema, Gold materialized view, constraint refinements
- Data strategy documentation in `docs/DATA_STRATEGY.md`

## Repository layout

- backend: Fastify API service
- workers: ingestion and background workers
- database: SQL migrations and data model artifacts
- frontend: React + Vite + Tailwind UI
- tests: consolidated test assets
- docs: architecture and operational documentation
- scripts: operational helper scripts

## Local development

### 1. Install dependencies

npm install

### 2. Start local infrastructure

docker compose up -d

### 3. Apply migrations

chmod +x scripts/apply-migrations.sh
./scripts/apply-migrations.sh

### 4. Run backend

npm run dev --workspace backend

### 5. Run workers

npm run dev --workspace workers

### 6. Run frontend

npm run dev --workspace frontend

## Environment files

Copy the following example files:

- backend/.env.example
- workers/.env.example

**Phase 3 — Complete**
- Backend wired to PostgreSQL (connection pool) and Redis (ioredis with TTL caching)
- Fastify plugin route architecture with shared error contract (`AppError` + `setErrorHandler`)
- `GET /v1/story/:id/tree` — flat comment fetch with closure table depth, TypeScript tree assembly, age-based Redis cache TTL, optional `maxDepth` query param
- `GET /v1/story/:id/metrics` — materialized view + supplemental queries (participant count, top-level count, depth distribution)
- `GET /v1/analytics/trending` — HN gravity decay scoring (`score / (age_hours + 2)^1.5`), 48h window, pagination, 5min Redis cache
- Migration 004: enriched `story_metrics` materialized view with `participant_count`, `top_level_count`, `time_unix`; partial index for trending query
- Silver worker now refreshes `story_metrics` view concurrently after each transform job
- Unit tests for tree assembler (9 cases including orphans, maxDepth pruning, large trees)

**Phase 4 — Complete**
- React 18 + Vite + TypeScript frontend with Tailwind CSS
- Modern card-based design with dark mode toggle (system preference detection + localStorage)
- Trending page (`/`): ranked story cards with score, comments, author, time ago, pagination
- Story page (`/story/:id`): story header with external link, metrics panel (4-stat grid + depth distribution bar chart), recursive collapsible comment thread
- Comment threading: depth-based color-cycling borders, auto-collapse at depth > 3, `[-]/[+]` toggle with reply count, raw HTML rendering for HN comment markup
- TanStack Query for data fetching with 60s stale time and automatic parallel queries
- Vite dev proxy forwarding `/v1/*` to backend; `@fastify/cors` registered for production
- Shared components: loading spinner, skeleton cards, error/empty states, pagination
- Production build: 220KB JS + 18KB CSS (70KB + 4KB gzipped)

**Phase 5 — Complete**
- `prom-client` metrics: HTTP request duration histogram, total request counter, cache hit/miss counters, API error counter, default Node.js process metrics
- `GET /metrics` Prometheus scrape endpoint (no /v1 prefix, excluded from rate limiting)
- Kubernetes-style health probes: `GET /health/live` (liveness — always 200) and `GET /health/ready` (readiness — DB + Redis ping with 503 on failure)
- `@fastify/rate-limit`: 120 req/min global limit on all API routes
- `X-Request-Id` correlation header on every response (Fastify UUID request ID forwarded)
- Pino structured JSON logger in workers (replaces all `console.log/error` calls)
- Prometheus + Grafana added to `docker-compose.yml` (Prometheus on :9090, Grafana on :3001)
- `config/prometheus.yml` scrape config targeting backend `/metrics` endpoint

**Phase 6 — Complete**
- 70 tests, 0 failures across 15 test files using Node.js built-in `node:test` runner — zero added test-framework dependencies
- Workers unit tests: `backoff`, `idempotencyStore`, `hnItemParser`, `sortCommentsBfs`, `HnTreeFetcher` (41 cases, no infrastructure required)
- Backend unit tests: `assembleTree` including maxDepth pruning, orphan handling, and performance benchmarks at 1K and 5K nodes (14 cases)
- Route integration tests: all five Gold API routes tested via Fastify `inject()` with mocked DB and Redis — covers 400/404/200 paths, cache HIT/MISS behaviour, and response shape (25 cases)
- DB integration tests: closure table SQL correctness and full migration suite verified against a real PostgreSQL instance; skip gracefully when `TEST_DATABASE_URL` is not set (9 cases)
- CI updated: `postgres:16` service container, migration step, and test step with `TEST_DATABASE_URL` — DB integration tests run on every push
- Production code change: exported `sortCommentsBfs` from `silverWorker.ts` to make it directly testable

## Next implementation steps

- Phase 7: Frontend component tests (Vitest + Testing Library) and end-to-end tests (Playwright)
