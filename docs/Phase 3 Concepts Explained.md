# Phase 3 Concepts — A Backend Tutorial

A term-by-term deep dive into every concept across the 7 implementation steps of
Phase 3. Written for someone new to backend development: each term is tackled
head-on, no analogies.

## The big picture first

This system is a **medallion architecture** — data flows Bronze (raw HN JSON) →
Silver (clean relational tables) → Gold (analytics-ready API responses). Phases
1–2 built Bronze and Silver as *background workers* (processes with no web
server — they just pull data and write to Postgres). Phase 3 builds the
**serving layer**: a web server that reads Silver tables and returns Gold JSON
over HTTP. The reason the backend has "zero database code" is that until now,
nothing on the web side ever needed to read the database. That is step 1.

---

## Step 1 — Backend Foundation

This step builds four independent pieces of plumbing.

### Dependencies: `pg`, `@types/pg`, `ioredis`

A **dependency** is external code your project pulls in rather than writes
itself, tracked in `package.json` and downloaded into `node_modules` by
`npm install`.

- **`pg`** is the PostgreSQL *driver* (a.k.a. client library). A driver is code
  that knows how to speak a database's wire protocol — the exact bytes Postgres
  expects over a TCP connection. Without it, your Node process has no way to send
  `SELECT ...` to Postgres and decode the reply. Your workers already depend on
  `pg`; the backend didn't, because it never queried anything.
- **`@types/pg`** is a *type definitions* package. `pg` itself is plain
  JavaScript. TypeScript needs a description of `pg`'s shapes — what
  `pool.query()` accepts and returns — to type-check your code. The `@types/`
  prefix is a community convention (the "DefinitelyTyped" project). It is a
  **dev dependency**: needed to compile, not to run.
- **`ioredis`** is the driver for Redis — same idea as `pg`, different store.

"Mirror versions from workers: pg ^8.13.3" means use the same version the
workers already use, so both halves of the monorepo behave identically. The `^`
means "8.13.3 or any newer 8.x" — compatible updates allowed, no jump to 9.x.

### Connection Pool (`db/pool.ts`)

Opening a database connection is expensive: a TCP handshake, authentication, and
Postgres forking a backend process for you. Doing that per web request would be
slow and would exhaust the database (Postgres has a hard connection limit, often
~100).

A **connection pool** opens a fixed set of connections once, keeps them alive,
and hands them out temporarily. A request "borrows" a connection, runs a query,
and returns it for the next request to reuse.

The settings:
- **`max: 10`** — at most 10 open connections. Requests 11+ *wait in a queue*
  until one frees up. A deliberate ceiling so the backend can never overwhelm
  Postgres.
- **`idleTimeoutMillis: 30_000`** — a connection unused for 30s is closed to
  free resources. (`30_000` is just `30000`; the underscore is a readability
  separator.)
- **`connectionTimeoutMillis: 5_000`** — if borrowing a connection takes more
  than 5s (pool exhausted or DB unreachable), fail fast instead of hanging.

**Singleton** means exactly one Pool exists for the whole process. `getPool()`
returns the one shared instance, creating it on first call; `closePool()` shuts
it down at exit. "Create once, reuse everywhere" is the singleton pattern.

### Redis client (`redis/client.ts`)

**Redis** is a separate database that stores data *in RAM* rather than on disk.
That makes reads and writes extremely fast (microseconds) but transient — it is
used as a **cache**, a place to stash expensive-to-compute answers for a short
time. Used in steps 3–5 so repeated requests don't re-run heavy queries.

- **`getRedis(config)` / `closeRedis()`** — same singleton pattern as the pool.
- **`lazyConnect: true`** — don't open the Redis connection the instant the
  client is constructed; wait until the first command. Keeps startup clean and
  lets the backend boot even if Redis is momentarily down.
- **`maxRetriesPerRequest: 3`** — retry a failed command up to 3 times before
  giving up. Because Redis is *only* a cache here, a failure should degrade
  gracefully (fall back to the database), never crash a request.

### Error contract (`errors.ts`)

An **error contract** is a promise about the *shape* of every error your API
returns, so clients can rely on it.

- **`AppError` class with a `statusCode` property** — a custom error type. In JS
  you `throw` errors; a class lets you attach data (here, the HTTP status code).
  Route code can `throw new AppError(404, "Story not found")` and trust it will
  render correctly.
- **HTTP status codes** — a standardized vocabulary for request outcomes:
  - **`400` Bad Request** — the *client* sent something invalid (e.g.
    `/story/abc/tree`).
  - **`404` Not Found** — valid request, but the thing doesn't exist.
  - **`500` Internal Server Error** — the *server* broke. Rule: 4xx = caller's
    fault, 5xx = your fault.
- **`setErrorHandler`** — Fastify lets you register one central function that
  catches every thrown error and converts it to the standard
  `{ statusCode, error, message }` JSON. Guarantees the contract in one place.

### Fastify: plugins, `decorate`, route prefixes

**Fastify** is the web framework — it listens on a port, parses HTTP requests,
routes them to handlers, and serializes responses.

- **`app.decorate("db", pool)`** — *decoration* attaches a property to the
  Fastify instance so every route can reach it via `app.db` instead of importing
  globals. You decorate `db` and `redis` once at startup. This is dependency
  injection.
- **Route plugins** — a **plugin** is a self-contained `async` function that
  registers a slice of routes. `storyTree.ts`, `storyMetrics.ts`, `trending.ts`,
  and `health.ts` each register their own routes. Separation by responsibility.
- **Route prefixes** — registering a plugin under prefix `/v1` turns
  `/story/:id/tree` into `/v1/story/:id/tree`. The `/v1` is **API versioning**:
  later breaking changes go under `/v2` without breaking existing clients.
- **`:id`** is a **path parameter** — a named variable slot. `/v1/story/42/tree`
  makes `request.params.id === "42"` (always a string until you parse it).

### Graceful shutdown: `SIGTERM` / `SIGINT`

When you stop a process, the OS sends a **signal**. `SIGINT` is Ctrl-C;
`SIGTERM` is what Docker/Kubernetes send to ask a process to stop. By default
these kill instantly — mid-request, with pool connections abandoned.

**Graceful shutdown** catches those signals and cleans up in order: stop
accepting new requests (`app.close()`), let in-flight requests finish, then
`closePool()` and `closeRedis()`. Prevents dropped requests and leaked
connections on every deploy.

### TypeScript module augmentation (`plugins/types.ts`)

When you `app.decorate("db", pool)`, TypeScript doesn't *know* `app.db` exists —
the `FastifyInstance` type has no `db` field, so `app.db` would be a type error.
**Module augmentation** reopens a type from another package and adds fields:

```ts
declare module "fastify" {
  interface FastifyInstance {
    db: Pool;
    redis: Redis;
  }
}
```

Purely compile-time — zero runtime effect — but it makes `app.db` type-safe and
autocompletable everywhere.

---

## Step 2 — Materialized View Refresh

### What a materialized view is

A regular **view** is a saved query — a virtual table re-run on every read. A
**materialized view** runs the query *once* and stores the *result* on disk like
a real table. Reads are then fast, but the data is a **snapshot** — frozen at
the last build. `story_metrics` aggregates comment counts and depths per story;
recomputing that on every API call would be wasteful, hence materialization.

The problem (Gap 5): a snapshot never updates itself. New comments land in
Silver, but `story_metrics` shows old numbers until something rebuilds it.

### `REFRESH MATERIALIZED VIEW CONCURRENTLY`

`REFRESH MATERIALIZED VIEW story_metrics` re-runs the query and replaces the
snapshot. Plain refresh takes an **exclusive lock** — it blocks *all reads* of
the view while rebuilding. `CONCURRENTLY` rebuilds in the background and swaps
the result in atomically, *without* blocking readers. The cost: **it requires a
unique index on the view** (Postgres needs a unique key to diff old vs new
rows). `idx_story_metrics_story_id` already provides this.

### Where it's placed: after `COMMIT`, outside the transaction

A **transaction** is a group of writes that succeed or fail as a unit —
`BEGIN ... COMMIT`. Everything between is atomic: if anything fails, `ROLLBACK`
undoes all of it. The Silver worker wraps its upserts in one transaction so a
story is never half-written.

The refresh goes *after* `client.release()` in the `finally` block — after the
transaction commits and the pooled connection is returned. Reasons:
1. You don't want the (potentially slow) refresh holding the transaction open.
2. **Isolation of failure** — it is wrapped in `try/catch` that only logs. If
   the refresh fails, the Silver data is *already committed*; a stale view for a
   few minutes is acceptable, but a failed refresh must never fail the job.

`client.release()` returns the borrowed connection; the refresh then uses
`pool.query(...)` directly (a fresh connection).

---

## Step 3 — `GET /v1/story/:id/tree`

The hardest endpoint: validation, SQL fetching, tree assembly, caching.

### Param validation

`request.params.id` arrives as a **string** ("42", "abc", "-5", or a huge
number). Before touching the database, parse it as a **positive integer** and
reject anything else with `400`. This produces a clean error for bad input and
is a first line of defense — you never pass unchecked user input further in.

### The SQL: `SELECT`, `JOIN`, `LEFT JOIN`, parameters

```sql
SELECT s.id, s.title, ..., u.hn_user_id AS author
FROM stories s
LEFT JOIN users u ON u.id = s.by_user_id
WHERE s.id = $1
```

- **`SELECT ... FROM stories s`** — read columns from `stories`, aliased `s`.
- **`JOIN`** stitches rows from two tables on a matching column. `stories` stores
  `by_user_id` (a numeric foreign key), not the username; join to `users` to get
  the readable `hn_user_id`.
- **`LEFT JOIN`** vs plain `JOIN`: an inner join drops the story if there is no
  matching user. A **left join** keeps the story regardless, filling author with
  `NULL` if absent. Use LEFT so a story with a missing author still returns.
- **`AS author`** renames the output column.
- **`$1`** is a **parameterized query placeholder**. You pass `[id]`
  separately; the driver sends the value apart from the SQL text. This is the
  defense against **SQL injection** — input like `1; DROP TABLE stories` is
  always treated as a value, never as SQL. **Never** string-concatenate user
  input into queries; always use `$1, $2, ...`.

"Return 404 if no row" — an empty result means that story id doesn't exist.

### The comments query and the closure table

```sql
SELECT c.id, c.parent_comment_id, c.text, ...,
       COALESCE((SELECT MAX(cc.depth) FROM comment_closure cc
                 WHERE cc.descendant_id = c.id), 0) AS depth
FROM comments c
LEFT JOIN users u ON u.id = c.by_user_id
WHERE c.story_id = $1 AND c.is_deleted = FALSE
ORDER BY c.time_unix ASC
```

- **`WHERE c.story_id = $1 AND c.is_deleted = FALSE`** — only this story's
  comments, excluding soft-deleted ones. (**Soft delete**: rows aren't removed,
  just flagged `is_deleted = TRUE`, preserving history; filter them at read
  time.)
- **`ORDER BY c.time_unix ASC`** — oldest first, so parents generally appear
  before their replies (the same BFS-ordering insight the Silver worker's
  `sortCommentsBfs` relies on).
- **The `depth` subquery + closure table** — a **closure table**
  (`comment_closure`) stores tree hierarchy in a flat table: for every comment,
  a row for *each ancestor* with the `depth` (distance) between them. A comment 3
  levels deep has closure rows to its parent (1), grandparent (2), and root (3).
  `MAX(depth)` = distance to its farthest-up ancestor = absolute depth.
- **Subquery** — the nested `(SELECT MAX(...) ...)`, evaluated per comment row.
- **`COALESCE(x, 0)`** returns the first non-NULL argument. A top-level comment
  has no ancestors, so `MAX` yields `NULL`; `COALESCE(..., 0)` makes it depth 0.

### Tree assembly (`lib/treeAssembler.ts`)

The database gives a **flat list** — each comment carries a `parent_comment_id`.
This "each node knows its parent" form is an **adjacency list**. The API needs a
**nested tree** — each node with a `children` array. Converting one to the other
is *tree assembly*.

The algorithm (O(n) single pass — same pattern as `sortCommentsBfs`):
1. **Build a `Map<id, CommentNode>`** — put every comment in it keyed by id,
   each with an empty `children: []`.
2. **Link children to parents** — for each comment, look up its
   `parent_comment_id` in the Map and push the comment into that parent's
   `children`. Roots (no parent) go into the top-level array.
3. **Orphans become roots (safety)** — if a comment's parent isn't in the Map
   (deleted/missing), treat it as a root so no comment vanishes.

- **`O(n)`** is **Big-O notation** — how runtime scales with input size `n`.
  `O(n)` = linear: 2× the comments, 2× the time. The Map is what makes it O(n);
  scanning the list to find each parent would be `O(n²)` — catastrophic on big
  threads. The Map turns each lookup into ~constant time.
- **`maxDepth` query param** — an optional `?maxDepth=3`. A **query parameter**
  is the `?key=value` part of a URL, for optional inputs (vs path params for
  required ones). It *prunes* the tree, dropping children deeper than the limit —
  a safety valve for enormous threads.

### Response shape and caching

The response is nested JSON: a `story` object, a `tree` array of nodes each with
`children`, and a `meta` block (`totalComments`, `maxDepth`, `fetchedAt`).
Fastify **serializes** this JS object to a JSON string over HTTP.

**Caching by TTL:**
- **Redis key `tree:{storyId}`** — a cache entry is a key→value pair, named by
  what it holds. Store the serialized tree under `tree:42`.
- **TTL (time to live)** — an expiry. Redis auto-deletes the entry after the
  TTL. Per request: check `tree:42`; on a **hit**, return instantly; on a
  **miss**, run the queries, build the tree, store with a TTL, return it.
- **TTL by story age** (`<24h: 60s | 1–7d: 5min | >7d: 30min`) — recent stories
  get new comments fast, so cache briefly; old stories are frozen, so cache
  long. Tuning **cache invalidation** — freshness vs performance — to the data.

---

## Step 4 — `GET /v1/story/:id/metrics`

### View + supplemental queries

Base numbers come from the `story_metrics` materialized view (fast,
precomputed). Some stats the current view can't provide, so you run
**supplemental queries** — extra queries at request time to fill the gaps
(folded into the view in Phase 5).

### `Promise.all` — running queries in parallel

The three supplemental queries are independent. A **`Promise`** represents an
async operation that finishes later (every DB query returns one).
**`Promise.all([q1, q2, q3])`** fires all three at once and waits for the
slowest — total time ≈ `max(t1, t2, t3)` instead of `t1 + t2 + t3`. With 10 pool
connections they run truly concurrently. The standard way to parallelize
independent I/O.

### Aggregation: `COUNT`, `COUNT DISTINCT`, `GROUP BY`

- **`COUNT(*)`** — number of rows matching the `WHERE`. Top-level count filters
  `parent_comment_id IS NULL`.
- **`COUNT(DISTINCT by_user_id)`** — unique users, deduplicated. One user with 10
  comments counts once → participant count.
- **`GROUP BY 1`** (depth distribution) — grouping collapses rows sharing a value
  into one output row, aggregating per group. Groups comments by depth and
  `COUNT(*)`s each: "depth 0: 12, depth 1: 40, depth 2: 25 …". `GROUP BY 1` = the
  first selected column; `ORDER BY 1` sorts by it. Produces a histogram.

---

## Step 5 — `GET /v1/analytics/trending`

### Pagination: `limit` / `offset`

- **`limit`** — max rows per page (1–100, default 20).
- **`offset`** — rows to skip. `limit=20 offset=40` returns rows 41–60 (page 3).
  `LIMIT $1 OFFSET $2` enforces it.
- **`hasMore`** tells the client whether another page exists.

### The trending formula — gravity decay

```sql
s.score / POWER(EXTRACT(EPOCH FROM (NOW() - TO_TIMESTAMP(s.time_unix)))
                / 3600.0 + 2, 1.5) AS trend_score
```

A **ranking score** balancing popularity against freshness — a variant of HN's
own algorithm.
- **`TO_TIMESTAMP(s.time_unix)`** — stories store time as a **Unix timestamp**
  (seconds since Jan 1 1970 UTC). This converts that integer to a timestamp.
- **`NOW() - TO_TIMESTAMP(...)`** — how long ago the story was posted, as an
  **interval** (a duration).
- **`EXTRACT(EPOCH FROM ...)`** — turn the interval into raw seconds; `/ 3600.0`
  → hours. So this chunk is **age in hours**.
- **`+ 2`** — a constant so brand-new stories (age ≈ 0) don't divide by ~zero,
  and to soften ranking in the first couple of hours.
- **`POWER(age_hours + 2, 1.5)`** — the **gravity/decay** term: as a story ages,
  the denominator grows faster than linearly, so the score sinks. The exponent
  1.5 controls how aggressively old stories fall off.
- **`score / decay`** — high score lifts up; age drags down. Net effect: 500
  points from 2 hours ago outranks 600 points from 2 days ago.

### The rest of the query

- **`WHERE s.time_unix > EXTRACT(EPOCH FROM (NOW() - INTERVAL '48 hours'))`** —
  only stories from the last 48 hours. `INTERVAL '48 hours'` is a duration
  literal. Bounds the work — old stories can't trend anyway.
- **`AND is_deleted = FALSE AND is_dead = FALSE`** — exclude removed/dead
  stories.
- **`ORDER BY trend_score DESC LIMIT $1 OFFSET $2`** — best-first, one page.
- **`rank`** — the story's 1-based position in the sorted list, added in code.

Cached under `trending:{limit}:{offset}` with a 5-min TTL — the key includes
limit and offset because *each page is a distinct result*.

---

## Step 6 — Migration 004

### What a migration is

A **migration** is a versioned SQL script that changes the database **schema**
(structure — tables, columns, indexes, views). Numbered `001`, `002`, … and
applied in order, they give a reproducible, source-controlled history so any
environment can be brought to the same state.

### `IF NOT EXISTS` — idempotency

**Idempotent** means "safe to run more than once with the same result."
`CREATE INDEX IF NOT EXISTS` creates the index only if absent; re-running the
migration doesn't error. Migrations should be idempotent so a partial or repeated
run can't wedge the database.

### Partial index

```sql
CREATE INDEX ... ON stories (time_unix DESC)
  WHERE is_deleted = FALSE AND is_dead = FALSE;
```

An **index** is a secondary structure (usually a B-tree) that lets Postgres find
rows without scanning the whole table. `ON stories (time_unix DESC)` builds it
sorted by time descending — exactly the order the trending query needs, so
Postgres can walk the index instead of sorting the table.

A **partial index** adds a `WHERE` so it only covers matching rows — here, only
*active* stories. Since the trending query always filters to active stories,
indexing only those makes the index smaller, faster, and cheaper. The name
`idx_stories_time_unix_active` documents both the column and the condition.

### Rebuilding the materialized view + `FILTER`

The migration **drops and recreates** `story_metrics` to add `participant_count`,
`top_level_count`, and `time_unix`. You can't "add a column" to a materialized
view; you redefine it.

- **`COUNT(c.id) FILTER (WHERE c.is_deleted = FALSE)`** — the **`FILTER` clause**
  applies a condition to a *single aggregate*, so each `COUNT` counts a different
  subset in one pass: total, top-level, and distinct participants side by side.
  Cleaner and faster than separate subqueries.
- The **multiple `LEFT JOIN`s** with **`GROUP BY s.id, ...`** aggregate a story's
  comments and closure rows into one row per story. Every non-aggregated selected
  column must appear in `GROUP BY` — a SQL rule.
- The trailing **`CREATE UNIQUE INDEX`** re-establishes the unique index the view
  needs — for lookups and, crucially, so `REFRESH ... CONCURRENTLY` (step 2)
  keeps working after the rebuild.

---

## Step 7 — Tests

### Unit vs integration tests

- **Unit tests** exercise one small piece of logic **in isolation, no external
  systems**. `treeAssembler.test.ts` feeds hand-made flat arrays into the
  assembly function and asserts the returned tree — no database, no HTTP. Fast
  and deterministic. The cases are deliberate **edge cases**: empty, single root,
  deep chain, wide tree, orphans, and a 1000-node stress case to confirm O(n).
  Good unit tests target the *boundaries* where bugs hide.
- **Integration tests** exercise multiple pieces working **together** — route,
  validation, DB queries, serialization — as a real request would. They verify
  the wiring.

### `app.inject()`

Fastify's **`app.inject()`** simulates an HTTP request **in-process** — it hands
a fake request straight to the app and returns the response, *without* a real
network socket. `app.inject({ method: 'GET', url: '/v1/story/42/tree' })` runs
the full route pipeline and returns status code and body to assert on. Faster and
more reliable than a real server, while still testing the whole request path.

The cases mirror the error contract: **valid** (200 + correct shape), **404**
(unknown story), **400** (bad id), plus pagination and empty-window cases —
verifying not just success but that every failure mode returns the right status
and shape.

---

## Threads that tie the phase together

- **The pool, the error contract, and validation are *foundations*** — steps 3–5
  all lean on them. That is why step 1 comes first.
- **Caching (Redis) and precomputation (materialized view) are the same idea at
  different layers**: don't redo expensive work. The view precomputes per-story
  aggregates; Redis caches whole HTTP responses.
- **Everything user-supplied is validated and parameterized** before it reaches
  Postgres — that single discipline is most of the API's security and robustness.
