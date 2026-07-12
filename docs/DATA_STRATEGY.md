# Data Strategy: From Fragments to Data Products

> A reference architecture for transforming raw, fragmented API data into  
> production-grade analytical data products — using HackerNews ThreadForge  
> as the canonical example.

---

## Why This Document Exists

Most tutorials teach you how to call an API and render a result.  
This document teaches you something harder: **what to do when the raw API is not the product**.

When you encounter a data source that is fragmented, recursive, high-volume, or temporally inconsistent, a naive fetch-and-display approach breaks immediately — not in development, but in production, under real load, with real edge cases.

This document captures the architectural thinking behind ThreadForge so that the patterns can be repeated, adapted, and extended for any similar problem domain.

---

## The Problem Class

HackerNews exposes a Firebase API where:

- Every item (story, comment, job, poll) is a **separate JSON object** at its own URL.
- Comments reference only their **immediate children** through a `kids` array.
- There is **no endpoint that returns a full thread**. A thread with 800 comments requires 801 individual HTTP requests.
- The data is **mutable**: comments are edited, deleted, and marked dead after the fact.
- Items arrive with **no ordering guarantee** relative to one another.

This is the **fragmentation problem**: the API gives you puzzle pieces, not the picture.

The naive solution — fetch recursively at query time, assemble the tree in memory, serve it — works for one user on one story. It fails for:

- Multiple concurrent users on popular stories
- Large threads (500+ comments)
- Analytics queries that cross story boundaries
- Auditing, reproducibility, and data lineage

**The correct solution: treat the API as a source system, not an application backend.**

This shifts the problem from "how do I display the data?" to "how do I build a data product from a raw source?" — and that is the problem this architecture solves.

---

## The Medallion Architecture: A Mental Model

The Medallion (or Delta Lake) pattern organises data into three layers of increasing refinement:

```
┌───────────────────────────────────────────────────────────┐
│  BRONZE — Raw, immutable source data                      │
│  Exact API responses. No transformation. Append-only.     │
│  Preserves full history. The audit trail.                 │
└──────────────────────────┬────────────────────────────────┘
                           │  deterministic transform
┌──────────────────────────▼────────────────────────────────┐
│  SILVER — Normalised, validated, relational model         │
│  Domain entities. Referential integrity. Hierarchy.       │
│  The single source of truth for application queries.      │
└──────────────────────────┬────────────────────────────────┘
                           │  aggregation + caching
┌──────────────────────────▼────────────────────────────────┐
│  GOLD — Purpose-built analytical outputs                  │
│  Semantic APIs. Materialised views. Pre-joined results.   │
│  What the frontend and consumers actually touch.          │
└───────────────────────────────────────────────────────────┘
```

### Why three layers?

**Separation of concerns.** Each layer has exactly one responsibility. Bronze never transforms. Silver never serves APIs. Gold never queries Bronze.

**Reversibility.** If your Silver transform has a bug, you rerun it against the intact Bronze layer. You never re-fetch from the API. This is the difference between a fragile pipeline and a recoverable one.

**Auditability.** Bronze is the immutable record of what the source system actually said. This matters for debugging, compliance, and change detection.

**Performance isolation.** Expensive aggregations happen in the transform pipeline, not at query time. Gold endpoints serve pre-computed results.

**Independent evolution.** You can redesign your Silver schema without touching ingestion. You can add a new Gold endpoint without touching Silver.

---

## Bronze: The Immutable Ingestion Contract

### What Bronze Is

Bronze is a write-once, append-only log of source API responses. Every API response is stored **exactly as received** — same JSON structure, same field names, same null handling. No transformation, normalisation, or interpretation.

This matters because:

- Source APIs change. Bronze lets you re-process historical data against a new schema.
- Bugs in your transform don't corrupt your source data.
- You can answer the question "what did the API say on July 12 at 14:23?" without re-fetching.

### Ingestion Pipeline Design

The Bronze worker must be:

| Property | Why |
|---|---|
| **Async with bounded concurrency** | HN requires ~800 requests per large story. Unlimited concurrency would exhaust connections and violate rate limits. |
| **Retry with exponential backoff** | Network failures are transient. A naive failure drops data. Exponential backoff (base × 2^attempt) avoids thundering herd. |
| **Timeout per request** | A hanging connection is worse than a failed one. Hard timeouts prevent workers from stalling indefinitely. |
| **Idempotent** | Network failures cause retries. If the same item is fetched twice, the second write must be a no-op, not a duplicate. |
| **Breadth-first, not recursive** | Deep recursion (HN records 1,200+ depth) overflows the call stack. BFS uses a queue and processes tree levels sequentially — resumable, inspectable, bounded. |
| **Checksum-based deduplication** | `SHA-256(payload)` as a content fingerprint. Same content = same checksum = idempotent ignore. Changed content = new checksum = new Bronze row, preserving mutation history. |

### The Idempotency Key Pattern

An idempotency key is a deterministic identifier for a unit of work:

```
{run_id}:{story_id}:{operation_type}
```

Before executing any side effect, check the key. If seen, skip. This is safe to retry because repeated execution produces the same result. The key is stored with a TTL so it doesn't grow unbounded.

---

## Silver: The Relational Truth Layer

### What Silver Is

Silver is where raw data becomes queryable. The Silver transform:

1. Reads Bronze payloads
2. Validates and parses each item
3. Resolves entity relationships (story → user, comment → story → user)
4. Upserts into normalised tables
5. Builds the hierarchy representation

### The Hierarchy Problem: Why Tree Data Is Hard

HN comments form a tree. Every tree-in-database problem eventually confronts the same question:

> **Which storage strategy gives us the best tradeoff between write cost and read cost?**

Four classical strategies:

#### 1. Adjacency List
Each row stores its immediate parent ID only.

```sql
-- Finding all descendants requires recursive CTE
WITH RECURSIVE subtree AS (
  SELECT id FROM comments WHERE id = $root
  UNION ALL
  SELECT c.id FROM comments c JOIN subtree s ON c.parent_comment_id = s.id
)
SELECT * FROM subtree;
```

**Writes**: O(1) — just set parent_id.  
**Reads**: O(n) with recursive CTE — acceptable for small trees, expensive under load for large ones.  
**Best for**: Systems with frequent inserts and infrequent deep subtree reads.

#### 2. Materialized Path
Each row stores the full path from root: `"/1/47/892/1034/"`.

**Writes**: O(1) insert, but O(subtree) cost for any parent rename.  
**Reads**: `WHERE path LIKE '/1/47/%'` — very fast with a B-tree index prefix.  
**Best for**: Read-heavy trees that rarely restructure.

#### 3. Nested Sets
Each row stores left/right boundary values. Subtree = `WHERE lft BETWEEN parent.lft AND parent.rgt`.

**Writes**: O(n) — every insert requires renumbering boundaries.  
**Reads**: O(1) range query — extremely fast.  
**Best for**: Static or rarely-changing hierarchies.

#### 4. Closure Table
A separate table stores **every ancestor-descendant pair** with depth.

```sql
-- All descendants of node X
SELECT descendant_id FROM comment_closure
WHERE ancestor_id = $x;

-- Depth of any node
SELECT depth FROM comment_closure
WHERE ancestor_id = $root AND descendant_id = $x;

-- Insert a new comment: inherit parent's ancestry + self-reference
INSERT INTO comment_closure (ancestor_id, descendant_id, depth)
  SELECT ancestor_id, $new_id, depth + 1 FROM comment_closure
  WHERE descendant_id = $parent_id;
INSERT INTO comment_closure VALUES ($new_id, $new_id, 0);
```

**Writes**: O(depth) rows per insert — proportional to the node's depth in the tree.  
**Reads**: O(1) for any ancestry query — a simple equality join.  
**Storage**: ~2–3× the comment count (scales with average tree depth).  
**Best for**: Read-heavy systems that need fast subtree, ancestor, and depth queries.

### ThreadForge Recommendation: Adjacency + Closure Hybrid

ThreadForge uses **both**:

- **Adjacency list** as the **source of truth** for the Silver schema.  
  Writes are O(1). The `parent_comment_id` column is easy to understand and maintain.

- **Closure table** as the **query accelerator** computed during the Silver transform.  
  All Gold API queries (`GET /story/{id}/tree`, depth distribution, subtree counts) run against the closure table, not recursive CTEs.

This combination gives us:
- Fast Bronze ingestion (no tree locking)
- Fast Silver upserts (O(1) parent linkage)
- Fast Gold reads (O(1) ancestry/descendant queries)

The closure table is rebuilt deterministically from the adjacency list, so it is always recoverable from source data.

### The Upsert-Not-Insert Pattern

Every Silver write uses `INSERT … ON CONFLICT DO UPDATE`. This means:

- Re-running a transform job for the same story is safe
- HN comment edits are captured as Silver updates
- Deleted comments become `is_deleted = TRUE` (soft delete) rather than physical deletes
- Full mutation history stays in Bronze even when Silver reflects current state

---

## Gold: The Semantic API Contract

### The Core Principle: Frontend Never Reconstructs

The single most important Gold design principle:

> **The backend assembles. The frontend renders.**

Every Gold API endpoint returns data in the shape the consumer needs — not the shape the database stores it. A `GET /story/{id}/tree` response delivers the complete pre-assembled nested hierarchy. The frontend receives nodes with children already attached, depth already calculated, collapse metadata already included.

This boundary matters because:

- Tree reconstruction on the client is fragile, expensive, and hard to test
- Different clients (web, mobile, analytics scripts) get consistent results
- The backend can optimise the assembly algorithm independently
- Cache invalidation and freshness are controlled server-side

### Semantic API Examples

| Endpoint | Returns |
|---|---|
| `GET /story/{id}/tree` | Full nested hierarchy with depth, kids array, collapse hints |
| `GET /story/{id}/metrics` | Total comments, max depth, participant count, engagement stats |
| `GET /analytics/trending` | Rolling-window trend scores with rank movement |
| `GET /analytics/participants` | Top contributors, participation density by story |

### Caching Strategy

Gold endpoints are expensive to compute but cheap to serve. Redis caches:
- Full story trees (TTL proportional to story age — newer stories refresh more frequently)
- Analytics aggregates (TTL 5–30 minutes depending on query cost)
- ETag/Last-Modified headers for conditional GET support

---

## The Full-Stack Engineering Map

ThreadForge is deliberately designed to exercise every layer of the software stack:

| Discipline | Where It Appears |
|---|---|
| **Recursive algorithms** | BFS tree traversal in the ingestion worker; closure table construction |
| **Async programming** | Concurrent HTTP fetch pool; Promise.all with bounded concurrency |
| **Resilient network ingestion** | Retry + exponential backoff + jitter + circuit breaker + timeout |
| **Data engineering** | Medallion pipeline; Bronze→Silver transform; idempotent upserts |
| **Relational modeling** | Normalised schema; FK integrity; soft-delete; audit trail |
| **Hierarchical query optimisation** | Closure table; depth indexing; partial indexes on active comments |
| **API design** | Semantic endpoints; assembled responses; versioning; pagination |
| **Frontend architecture** | Virtualised recursive rendering; server/client state separation; lazy expansion |
| **Production engineering** | Graceful shutdown; observability hooks; schema migrations; CI/CD |

This is the full-stack problem. A solution that works at any one layer but not the others is not production software — it is a prototype.

---

## Design Decision Records

These are the key architectural choices made in ThreadForge and the reasoning behind them.

### DDR-001: TypeScript end-to-end

**Decision**: Use TypeScript for backend, workers, and frontend.

**Rationale**: Shared type definitions eliminate the class of bugs where the API contract diverges from the consumer's expectation. The `ParsedStory`, `ParsedComment`, and `TransformJob` types cross package boundaries in a monorepo. Compile-time type safety is cheap insurance against runtime failures.

**Alternative considered**: Python for workers (excellent async library ecosystem). Rejected because the type-sharing benefit across the full stack outweighed the ML/data tooling advantage.

### DDR-002: Adjacency List + Closure Table Hybrid

**Decision**: Store hierarchy twice — once as adjacency list for writes, once as closure table for reads.

**Rationale**: No single strategy optimises both write throughput and read query simplicity at scale. The closure table is a read-optimised projection of the adjacency list, rebuilt deterministically and therefore recoverable. Storage cost (~2–3× comment count) is acceptable for the query performance gained.

**Alternative considered**: Materialized path. Rejected because path string manipulation is error-prone and path-based LIKE queries degrade as tree depth grows.

### DDR-003: BullMQ for Phase 1 Worker Orchestration

**Decision**: Use BullMQ (Redis-backed) rather than Temporal or Airflow.

**Rationale**: BullMQ is self-contained (one Redis dependency), easy to operate, has excellent retry/backoff/dead-letter support, and ships working in hours. Temporal provides superior durability for long-running workflows but adds operational weight (Temporal server + DB) that is disproportionate for Phase 1.

**Migration path**: Replace BullMQ workers with Temporal workflows when story pipelines exceed ~10 minutes runtime or when the team needs durable saga patterns for multi-step compensation.

### DDR-004: PostgreSQL as Primary Store

**Decision**: PostgreSQL as the canonical data store for Bronze (JSONB), Silver (relational), and Gold (materialized views).

**Rationale**: PostgreSQL handles all three layers natively — `JSONB` for raw payloads, relational tables for Silver, `MATERIALIZED VIEW` for Gold. Avoiding a separate time-series or OLAP database reduces operational complexity at Phase 1. The recursive CTE support and partial index capabilities are exactly what closure table queries need.

**Migration path**: Add an OLAP store (DuckDB, ClickHouse) if cross-story analytical query latency exceeds targets under production load.

### DDR-005: No Transformation in Bronze

**Decision**: Bronze workers store API responses exactly as received. No field renaming, type coercion, or omission.

**Rationale**: Any transformation encodes assumptions about the data that may be wrong. By deferring all interpretation to the Silver transform, Bronze responses remain a complete and faithful record. When HN changes its API response format, Bronze already has the new format stored; the Silver parser is the only thing that needs updating.

---

## Applying This Pattern to Other Domains

ThreadForge is a specific instance of a general pattern. The same architecture applies wherever you encounter:

- **Fragmented APIs**: GitHub (issues → comments → reactions are separate endpoints), Slack (messages as events), Jira (tickets → subtasks → comments)
- **Recursive data**: Org charts, file system trees, product categories, comment threads, folder hierarchies
- **High-volume sources**: Social media firehoses, IoT sensor streams, financial tick data
- **Mutable sources**: Any API where records can be edited or deleted after initial creation

### Adaptation Checklist

When applying this pattern to a new domain, answer these questions for each layer:

**Bronze**
- What is the natural item unit? (HN: individual item by ID)
- What triggers a fetch? (HN: top stories API + recursive kids)
- What is the deduplication key? (HN: item_id + content checksum)
- What does idempotency look like? (HN: idempotency key per run+story)

**Silver**
- What are the core domain entities? (HN: Story, Comment, User)
- What is the hierarchy strategy? (HN: adjacency + closure)
- What are the natural access patterns? (HN: tree by story, comments by parent)
- How do mutations propagate? (HN: soft-delete, upsert)

**Gold**
- Who are the consumers and what shapes do they need?
- What aggregations are expensive enough to pre-compute?
- What is the cache invalidation strategy?
- What is the semantic contract (never expose internal schema to consumers)?

---

## Summary: The Seven Principles

1. **Treat the source API as untrusted raw material, not your data model.**
2. **Bronze is immutable. Transform separately. Never lose source data.**
3. **Silver is the single source of truth. All business logic lives here.**
4. **Gold exists to serve consumers efficiently. It is a derived layer, always reproducible.**
5. **Hierarchy strategies have real tradeoffs. Choose based on your read/write ratio.**
6. **Idempotency is not optional. Every write must be safe to repeat.**
7. **The backend assembles. The frontend renders. Never make the consumer reconstruct the hierarchy.**

These principles apply whether you are building a Hacker News analytics product, a GitHub code review platform, or an enterprise knowledge graph. The domain changes. The architecture does not.

---

*Document maintained in `/docs/DATA_STRATEGY.md`.*  
*For implementation details, see the inline comments in `workers/src/ingestion/` and `workers/src/transform/`.*
