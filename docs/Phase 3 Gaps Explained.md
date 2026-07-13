# Phase 3 Gaps — Explained

Phases 1 & 2 built the data pipeline: the Bronze ingestion worker fetches raw
Hacker News data, and the Silver transform worker cleans it into normalized
relational tables. That half is solid and complete.

Phase 3 is the **serving layer** — a web backend that reads those tables and
returns them to the outside world over HTTP as three API endpoints. The gaps
below are everything standing between "the data exists in Postgres" and "a client
can request it." Each gap explains the technical terms head-on.

---

## Gap 1: The backend has no database connection

**Severity: 🔴 Blocker**

The **backend** is the process that handles incoming web requests (built with
Fastify). The **workers** are separate background processes that fetch and
transform data. They are different programs. The workers were given a database
**driver** — the library (`pg`) that knows how to talk to PostgreSQL — but the
backend never was. `DATABASE_URL` (the connection string that says where the
database lives) is read in `config.ts` but nothing uses it.

So the backend can currently accept a web request but has no way to run a
`SELECT` against Postgres and return the result.

**What needs to happen:** install the `pg` driver in the backend and create a
**connection pool** — a small set of reusable database connections that requests
borrow and return, rather than opening a fresh (expensive) connection every time.
This mirrors the pool the workers already use.

---

## Gap 2: No route organization

**Severity: 🔴 Blocker**

A **route** is a mapping from a URL (like `/story/42/tree`) to the function that
handles it. Right now the backend is a single flat `server.ts` file with two
inline handlers. Adding three new endpoints — each with its own database queries,
input validation, caching, and error handling — into one file makes it unreadable
and unmaintainable.

**What needs to happen:** split the code into **route plugins** — separate,
self-contained files, one per area of responsibility (story endpoints, analytics
endpoints, health checks). Fastify registers each plugin into the app. This is
*separation of concerns*: each file owns one slice of the API.

---

## Gap 3: Building the comment tree is complex

**Severity: 🟡 Needs a decision**

Hacker News comments are **nested** — replies under replies under replies. But
the database stores them **flat**: each comment row simply carries a
`parent_comment_id` pointing at the comment it replied to. This flat "each row
knows its parent" structure is called an **adjacency list**.

The API needs to return a **tree** instead — each comment containing an array of
its `children`. Converting the flat list into the nested tree is *tree assembly*.
The question is *where* that assembly happens:

- **Option A (recommended):** fetch the flat list, then build the tree in
  TypeScript (application code). Simpler SQL, easy to debug, flexible response
  shape.
- **Option B:** have PostgreSQL build the nested structure directly using a
  *recursive query*. Fewer round trips, but complex SQL that is harder to
  maintain and extend.

**What needs to happen:** go with Option A, and write the assembly logic. Done
efficiently (using a lookup map), this is a single **O(n)** pass — the runtime
grows linearly with the number of comments, not exponentially.

---

## Gap 4: The metrics view is incomplete

**Severity: 🟡 Partial**

There is a **materialized view** called `story_metrics`. A materialized view is a
query whose *result* is precomputed and stored, so reading it is fast (no
recomputation on each request). The current one holds basic stats: `story_id`,
`title`, `score`, `descendants`, `comment_count`, `max_depth`.

The `/story/{id}/metrics` endpoint needs richer data the view doesn't have:
- **Participant count** — how many *distinct* users commented.
- **Depth distribution** — how many comments exist at each nesting level.
- **Top-level comment count** — comments replying directly to the story.

**What needs to happen:** for Phase 3, run **supplemental queries** at request
time (extra queries that compute the missing stats on demand). Later, these can be
folded into a richer materialized view.

---

## Gap 5: The metrics view never refreshes

**Severity: 🟡 Easy fix**

A materialized view is a **snapshot** — it is frozen at the moment it was last
built and does *not* update itself when new data arrives. Nothing in the codebase
ever rebuilds `story_metrics`, so it shows stale numbers indefinitely.

**What needs to happen:** after the Silver worker finishes writing new data, call
`REFRESH MATERIALIZED VIEW CONCURRENTLY story_metrics`. The `CONCURRENTLY` keyword
rebuilds the view in the background *without blocking* anyone reading it (this
requires a unique index on the view, which already exists). It is a small addition
to `silverWorker.ts`, wrapped in error handling so a failed refresh never fails
the ingest job.

---

## Gap 6: "Trending" has no definition

**Severity: 🟡 Needs design**

The README promises a trending endpoint, but "trending" is not yet defined — there
is no formula for what makes a story trend. Highest score ever? Most recent?
Something in between?

**What needs to happen:** define a **ranking score** that balances popularity
against freshness, so a high-scoring recent story outranks an even higher-scoring
old one. The proposed formula (a variant of HN's own) divides a story's score by a
**decay** term based on its age:

```
trend_score = score / (age_in_hours + 2)^1.5
```

As a story ages, the denominator grows, pushing its score down. Compute this
on-the-fly over stories from the last 48 hours, order by it, and cache the result
briefly (see Gap 7).

---

## Gap 7: Caching isn't wired up

**Severity: 🟡 Nice to have**

**Caching** means storing the result of expensive work so repeat requests can
return it instantly instead of recomputing. **Redis** is a database that keeps
data in RAM (memory), which makes it extremely fast — ideal for a cache.
`REDIS_URL` is present in the config, but no Redis **client** (the `ioredis`
library) is installed in the backend, so nothing actually caches anything.

**What needs to happen:** install `ioredis` and add a thin cache layer. Before
running an expensive query (the comment tree, the trending list), check Redis for
a stored answer; if present (a *cache hit*), return it; if not (a *miss*), compute
it, store it with a **TTL** (time-to-live — an expiry after which Redis
auto-deletes it), and return it. This makes repeat requests near-instant while
keeping data reasonably fresh.

---

## Gap 8: No input validation or error contract

**Severity: 🔴 Blocker**

**Input validation** means checking that a request's inputs are well-formed
*before* using them. A URL like `/story/abc/tree` has a story id of `abc`, which
is not a number — right now nothing catches that, so it flows straight into a
database query and causes a confusing failure.

An **error contract** is a promise that every error the API returns has the same
predictable shape, using standard **HTTP status codes**:
- **400 Bad Request** — the client sent something invalid (`abc` is not an id).
- **404 Not Found** — the request was valid but the story doesn't exist.
- **500 Internal Server Error** — the server itself failed.

**What needs to happen:** validate route parameters (parse the id as a positive
integer, reject otherwise with 400), check the story exists (404 if not), and
register one central error handler that returns a consistent
`{ statusCode, error, message }` response for every failure.

---

## Summary

| Gap | One-line summary | Severity |
|-----|------------------|----------|
| 1. No DB connection | Backend can't read from the database | 🔴 Blocker |
| 2. No route structure | Code is disorganized for growth | 🔴 Blocker |
| 3. Tree assembly | Need logic to nest flat comments | 🟡 Needs decision |
| 4. Incomplete metrics | View missing participants/depth stats | 🟡 Partial |
| 5. Stale metrics | Materialized view never refreshes | 🟡 Easy fix |
| 6. No trending algo | "Trending" undefined | 🟡 Needs design |
| 7. No caching | Every request recomputes from scratch | 🟡 Nice to have |
| 8. No validation | Bad inputs cause errors | 🔴 Blocker |

**Bottom line:** the data pipeline (Phases 1–2) is solid and complete. Phase 3
builds the serving layer on top of it — connecting the backend to the database,
organizing the code, and writing three endpoints that turn stored data into useful
API responses.

> For a deeper term-by-term walkthrough of how each of these gaps is implemented,
> see [Phase 3 Concepts Explained](./Phase%203%20Concepts%20Explained.md).
