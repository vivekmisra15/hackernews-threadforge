# HackerNews ThreadForge

ThreadForge turns Hacker News discussion threads into a queryable analytical dataset. It runs as four parts: an ingestion worker, a transform worker, a REST API, and a React frontend.

## The Hacker News API

The Hacker News Firebase API returns one JSON object per item, each at its own URL. A comment lists only the IDs of its direct replies. No endpoint returns a whole thread, so a thread with 800 comments takes 801 requests. Items can be edited or deleted after they are published, and they arrive in no guaranteed order.

Assembling that tree on demand works for one reader on one story. It stops working when several readers request the same large thread, and it cannot answer questions that span stories at all.

## The API as a source system

Treat the API as a source system rather than as a backend. Data is fetched once, stored, and afterwards read from storage. That moves the problem from displaying a thread to building a dataset, and the rest of the architecture follows from it.

## Bronze, Silver, Gold

Three layers, each with one job.

| Layer | What it holds | What it guarantees | What it does not do |
|---|---|---|---|
| Bronze | API responses stored as received, with a SHA-256 content checksum | Source data is kept; a faulty transform is re-run against it without re-fetching from HN | No parsing, no field renaming, no interpretation |
| Silver | Typed users, stories, comments, and the comment hierarchy | Ancestry is recorded explicitly rather than inferred at query time | Serves no traffic directly |
| Gold | The `story_metrics` materialized view | Aggregates are computed before the request arrives | Holds nothing that Silver cannot rebuild |

Bronze rows are unique on `(item_id, checksum)`. Re-fetching unchanged content is ignored; changed content writes a new row, so edits to a comment leave a trail. Silver writes are `INSERT … ON CONFLICT DO UPDATE`, and deletions are recorded as `is_deleted = TRUE` rather than removing the row.

## Comment hierarchy

Comments carry a `parent_comment_id`, but it has no foreign key on it — migration 003 drops that constraint so BFS ingestion is not forced into a write order. The `comment_closure` table is the authority. It stores one row for every ancestor-descendant pair along with the depth between them.

That costs roughly two to three rows per comment. In exchange, "every reply beneath this comment" and "how deep does this thread go" are equality joins rather than recursive queries, and the table is rebuilt deterministically from the comment rows if it is ever lost.

## Endpoints

Three data endpoints:

| Endpoint | Returns |
|---|---|
| `GET /v1/story/:id/tree` | The full discussion as a nested tree, with depth attached to each comment and optional pruning via `maxDepth`. |
| `GET /v1/story/:id/metrics` | Comment totals, participant count, top-level count, and the depth distribution for one story. |
| `GET /v1/analytics/trending` | The last 48 hours of stories ranked by `score / (age_hours + 2)^1.5`, paginated. |

The API assembles the tree before responding. The frontend renders what it is given and does not reconstruct the hierarchy itself.

Alongside those: `GET /health/live` and `GET /health/ready` for liveness and readiness, `GET /v1/status` for configuration, and `GET /metrics` for Prometheus.

## Metrics and health checks

The backend exports five application metrics: `http_request_duration_seconds`, `http_requests_total`, `cache_hits_total`, `cache_misses_total`, and `api_errors_total`. Read them against each other rather than one at a time. A rise in cache misses is one thing that can account for a rise in request duration; either number on its own says little.

`/health/ready` pings PostgreSQL and Redis and returns 503 if either is unreachable, which keeps traffic off the service while a dependency is down. Every response carries an `X-Request-Id` header for correlation.

## Further reading

- `docs/DATA_STRATEGY.md` — the reasoning behind each layer, the four hierarchy storage strategies that were considered, and the design decision records.
- `.learning/` — a generated walkthrough of the same material for a non-developer reader. Regenerate with `npm run learning:refresh`.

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

---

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

```bash
npm install
```

### 2. Start local infrastructure

```bash
docker compose up -d
```

### 3. Apply migrations

```bash
chmod +x scripts/apply-migrations.sh
./scripts/apply-migrations.sh
```

### 4. Run backend

```bash
npm run dev --workspace backend
```

### 5. Run workers

```bash
npm run dev --workspace workers
```

### 6. Run frontend

```bash
npm run dev --workspace frontend
```

## Environment files

Copy the following example files:

- backend/.env.example
- workers/.env.example

## License

MIT. See [LICENSE](LICENSE).
