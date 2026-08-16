#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const repoRoot = process.cwd();
const outputDir = process.env.LEARNING_OUTPUT_DIR || ".learning";
const outRoot = path.join(repoRoot, outputDir);

const sourceRoots = [
  "backend/src",
  "workers/src",
  "database/migrations",
  "frontend/src",
  "config/prometheus.yml",
  "docker-compose.yml",
  "README.md",
  "docs/DATA_STRATEGY.md",
  "scripts/learning",
  "package.json",
  ".github/workflows/ci.yml",
  ".gitignore"
];

const moduleCatalog = [
  {
    id: "ingestion-fetch",
    layer: "Bronze",
    module: "Recursive Fetch",
    purpose: "Collect story and comment graph from Hacker News API with retries and bounded concurrency.",
    takesIn: "Story ID + runtime config (timeouts, concurrency, retry rules).",
    produces: "Raw API payload set with fetch metadata for downstream persistence.",
    role: "Entry point of data flow; ensures reliable capture before modeling.",
    dependencies: ["workers/src/ingestion/fetchTree.ts", "workers/src/ingestion/backoff.ts"],
    observability: ["Worker logs", "Retry counters (future extension)"]
  },
  {
    id: "bronze-sink",
    layer: "Bronze",
    module: "Raw Response Sink",
    purpose: "Persist raw responses idempotently into PostgreSQL Bronze store.",
    takesIn: "Fetched payloads and idempotency key/checksum.",
    produces: "Rows in raw_responses table (append-oriented, dedupe-safe).",
    role: "Creates immutable historical evidence and replay capability.",
    dependencies: ["workers/src/ingestion/pgRawSink.ts", "database/migrations/001_initial_bronze_silver.sql"],
    observability: ["DB insert outcomes", "Duplicate suppression signals"]
  },
  {
    id: "silver-transform",
    layer: "Silver",
    module: "Transform Worker",
    purpose: "Convert raw payloads to cleaned user/story/comment records.",
    takesIn: "Bronze raw payload batch + transform queue job context.",
    produces: "Upserted users, stories, comments, and closure relations.",
    role: "Turns raw events into trusted relational assets for analytics.",
    dependencies: ["workers/src/transform/silverWorker.ts", "workers/src/transform/hnItemParser.ts", "workers/src/transform/closureBuilder.ts"],
    observability: ["Transform job duration", "Parse/validation failures"]
  },
  {
    id: "gold-metrics",
    layer: "Gold",
    module: "Story Metrics View",
    purpose: "Materialize analytics-friendly aggregates for story-level metrics.",
    takesIn: "Silver normalized tables and closure hierarchy.",
    produces: "story_metrics materialized view with counts/depth/time attributes.",
    role: "Provides low-latency analytical read model for APIs and dashboarding.",
    dependencies: ["database/migrations/002_gold_views.sql", "database/migrations/004_gold_enhancements.sql"],
    observability: ["View refresh success/failure", "Refresh latency"]
  },
  {
    id: "api-tree",
    layer: "Serve",
    module: "Story Tree API",
    purpose: "Serve assembled hierarchical thread tree with optional depth pruning.",
    takesIn: "Story ID + optional maxDepth query param.",
    produces: "API response with story metadata and nested comments tree.",
    role: "Converts normalized DB rows into user-facing interaction structure.",
    dependencies: ["backend/src/routes/storyTree.ts", "backend/src/lib/treeAssembler.ts"],
    observability: ["HTTP duration histogram", "Cache hit/miss headers"]
  },
  {
    id: "api-metrics",
    layer: "Serve",
    module: "Story Metrics API",
    purpose: "Expose per-story participation/depth metrics from Gold + supplemental queries.",
    takesIn: "Story ID.",
    produces: "Metric object used by frontend analytics panel.",
    role: "Delivers decision-facing KPIs with stable contract.",
    dependencies: ["backend/src/routes/storyMetrics.ts", "backend/src/lib/metrics.ts"],
    observability: ["HTTP status and error counters", "Cache behavior"]
  },
  {
    id: "api-trending",
    layer: "Serve",
    module: "Trending API",
    purpose: "Rank stories using time-decay scoring for trend discovery.",
    takesIn: "Pagination params + recent stories/metrics data.",
    produces: "Ranked list of trending stories with score context.",
    role: "Primary business insight endpoint for opportunity scanning.",
    dependencies: ["backend/src/routes/trending.ts", "database/migrations/004_gold_enhancements.sql"],
    observability: ["Latency and request counters", "Cache hit ratio"]
  },
  {
    id: "frontend-consume",
    layer: "Consume",
    module: "Analytics UI",
    purpose: "Render trends and thread analytics for exploration and interpretation.",
    takesIn: "API responses for trending, story tree, and story metrics.",
    produces: "Interactive narrative of story performance and discussion structure.",
    role: "Human decision surface for data strategist learning and analysis.",
    dependencies: ["frontend/src/pages/TrendingPage.tsx", "frontend/src/pages/StoryPage.tsx", "frontend/src/components/story/CommentNode.tsx"],
    observability: ["Client error states", "Load/empty state behavior"]
  }
];

const handoffSections = [
  {
    title: "Backend Routes",
    items: [
      {
        file: "backend/src/routes/health.ts",
        label: "Health and status routes",
        layer: "Operations",
        purpose: "Tell humans and orchestration systems whether the service is alive, ready, and configured.",
        takesIn: "HTTP probe requests from Kubernetes, load balancers, or a curious learner.",
        produces: "Live, ready, health, and status responses with dependency checks.",
        role: "Protects the system from traffic when dependencies are not ready and gives a simple health picture.",
        failureModes: ["Database or Redis connectivity fails", "Configuration is missing", "Readiness returns 503"],
        kpis: ["Readiness success rate", "Probe latency", "Dependency availability"],
        strategicMeaning: "Shows whether the platform is safe to accept work and whether the support services are healthy."
      },
      {
        file: "backend/src/routes/metrics.ts",
        label: "Prometheus scrape route",
        layer: "Observability",
        purpose: "Expose runtime metrics in a machine-readable format for monitoring tools.",
        takesIn: "Scrape requests from Prometheus.",
        produces: "Prometheus text output from the metric registry.",
        role: "Makes the service measurable so performance and error patterns can be tracked over time.",
        failureModes: ["Registry not registered", "Scrape endpoint unavailable", "Metrics shape changes unexpectedly"],
        kpis: ["Scrape success rate", "Metric freshness", "Monitoring coverage"],
        strategicMeaning: "Turns the application into an observable system instead of a black box."
      },
      {
        file: "backend/src/routes/storyTree.ts",
        label: "Story tree route",
        layer: "Serve",
        purpose: "Build a nested comment tree for one story with optional depth pruning.",
        takesIn: "Story ID and optional maxDepth query param.",
        produces: "Story metadata plus a nested tree of comments.",
        role: "Converts raw relational rows into a human-friendly thread view.",
        failureModes: ["Invalid story ID", "Story not found", "Cache returns stale tree"],
        kpis: ["Tree latency", "Cache hit ratio", "Invalid-request rate"],
        strategicMeaning: "Gives learners and users the structure needed to understand discussion depth and flow."
      },
      {
        file: "backend/src/routes/storyMetrics.ts",
        label: "Story metrics route",
        layer: "Serve",
        purpose: "Expose participation and depth metrics for a single story.",
        takesIn: "Story ID.",
        produces: "Counts, depth distribution, and summary metrics for the story.",
        role: "Provides the decision-facing summary layer for analysis and dashboards.",
        failureModes: ["Materialized view is stale", "Story is missing", "Supplemental query fails"],
        kpis: ["Metrics latency", "Metric completeness", "Cache hit ratio"],
        strategicMeaning: "Shows whether a discussion is broad, deep, and active enough to matter."
      },
      {
        file: "backend/src/routes/trending.ts",
        label: "Trending route",
        layer: "Serve",
        purpose: "Rank recently active stories by a time-decay trend score.",
        takesIn: "Limit and offset pagination parameters.",
        produces: "Ranked list of trending stories with scores and pagination metadata.",
        role: "Creates the business-interest view for scanning what is rising now.",
        failureModes: ["Score query slows down", "Cache miss spike", "Recent-story filter is wrong"],
        kpis: ["Trending latency", "Cache hit ratio", "Ranking freshness"],
        strategicMeaning: "Converts discussion volume and recency into an attention signal."
      }
    ]
  },
  {
    title: "Workers",
    items: [
      {
        file: "workers/src/ingestion/fetchTree.ts",
        label: "Recursive HN fetcher",
        layer: "Bronze",
        purpose: "Walk the Hacker News tree and fetch all reachable items with retries and bounded concurrency.",
        takesIn: "Story ID plus ingestion controls such as timeout, backoff, and concurrency.",
        produces: "Fetched item payloads ready for persistence.",
        role: "First capture step; ensures the source graph is collected before any modeling occurs.",
        failureModes: ["HN API timeout", "Deep tree causes backlog", "Transient HTTP errors exhaust retries"],
        kpis: ["Fetch success rate", "Retry count", "Items fetched per story"],
        strategicMeaning: "Creates the raw evidence needed for all later layers."
      },
      {
        file: "workers/src/ingestion/pgRawSink.ts",
        label: "Bronze raw-response sink",
        layer: "Bronze",
        purpose: "Persist raw API payloads into PostgreSQL in an idempotent way.",
        takesIn: "Fetched payloads, metadata, and a checksum.",
        produces: "Rows in raw_responses with duplicate suppression.",
        role: "Locks in replayable raw history so later transforms can be rebuilt safely.",
        failureModes: ["Duplicate keys are not suppressed", "Database insert fails", "Checksum mismatch"],
        kpis: ["Insert success rate", "Duplicate suppression rate", "Bronze freshness"],
        strategicMeaning: "Preserves the source truth and prevents data loss during reprocessing."
      },
      {
        file: "workers/src/ingestion/rawSink.ts",
        label: "Raw response sink interface",
        layer: "Bronze support",
        purpose: "Define how raw payloads are written, deduplicated, and optionally previewed.",
        takesIn: "Normalized raw response objects.",
        produces: "A persisted Bronze record or a sink-side preview.",
        role: "Abstracts the sink so storage strategies can change without rewriting fetch logic.",
        failureModes: ["Sink contract drifts", "Preview sink diverges from database sink"],
        kpis: ["Sink compatibility", "Persistence latency", "Preview parity"],
        strategicMeaning: "Separates capture logic from storage mechanics."
      },
      {
        file: "workers/src/transform/silverWorker.ts",
        label: "Silver transform worker",
        layer: "Silver",
        purpose: "Consume Bronze records and upsert clean relational entities.",
        takesIn: "Transform jobs plus item IDs and raw payloads.",
        produces: "Users, stories, comments, and closure rows in normalized tables.",
        role: "Turns raw events into trusted analytical structure.",
        failureModes: ["Parse failure", "Transaction rollback", "Materialized view refresh fails"],
        kpis: ["Transform throughput", "Upsert success rate", "Refresh latency"],
        strategicMeaning: "Builds the trusted layer that all downstream analytics depend on."
      },
      {
        file: "workers/src/transform/hnItemParser.ts",
        label: "HN item parser",
        layer: "Silver support",
        purpose: "Convert raw HN JSON into typed story or comment objects.",
        takesIn: "Raw API payloads and the owning story ID.",
        produces: "Parsed story and comment domain objects.",
        role: "Normalizes source-specific JSON into consistent business entities.",
        failureModes: ["Unexpected item shape", "Missing author or text fields", "Deleted or dead items are mishandled"],
        kpis: ["Parse success rate", "Unknown-shape rate", "Deleted-item handling rate"],
        strategicMeaning: "Bridges the external API schema and the internal data model."
      },
      {
        file: "workers/src/transform/closureBuilder.ts",
        label: "Closure-table builder",
        layer: "Silver support",
        purpose: "Create ancestry rows so comment hierarchy can be queried quickly.",
        takesIn: "Comment ID plus parent comment ID.",
        produces: "Closure rows that encode all ancestor-descendant relationships.",
        role: "Makes deep thread analytics efficient and deterministic.",
        failureModes: ["Parent missing", "Closure rows inserted out of order", "Hierarchy depth is inconsistent"],
        kpis: ["Closure build success rate", "Tree query latency", "Hierarchy completeness"],
        strategicMeaning: "Keeps the thread shape available for analysis without expensive recursive queries."
      },
      {
        file: "workers/src/lib/logger.ts",
        label: "Structured worker logger",
        layer: "Operations",
        purpose: "Emit structured JSON logs from worker code.",
        takesIn: "Worker events, errors, and context.",
        produces: "Structured logs for search, alerting, and tracing.",
        role: "Makes the background system readable in production.",
        failureModes: ["Console logs bypass the logger", "Context fields are missing", "Error detail is too sparse"],
        kpis: ["Structured log coverage", "Error trace completeness", "Debug turnaround time"],
        strategicMeaning: "Improves operational clarity when background jobs fail or slow down."
      }
    ]
  },
  {
    title: "Migrations",
    items: [
      {
        file: "database/migrations/001_initial_bronze_silver.sql",
        label: "Initial Bronze and Silver schema",
        layer: "Foundation",
        purpose: "Create the base tables for raw responses and normalized entities.",
        takesIn: "A blank or prepared PostgreSQL database.",
        produces: "Core Bronze/Silver tables and foundational constraints.",
        role: "Defines the minimum structure needed to store and model HN data.",
        failureModes: ["Migration fails on a clean database", "Constraint mismatch", "Missing index slows downstream reads"],
        kpis: ["Migration success rate", "Schema completeness", "Rollback safety"],
        strategicMeaning: "Sets the trust boundary for everything the platform stores."
      },
      {
        file: "database/migrations/002_gold_views.sql",
        label: "Gold view base layer",
        layer: "Gold",
        purpose: "Create the first analytics-focused materialized views.",
        takesIn: "Silver tables with normalized story and comment data.",
        produces: "Gold views for fast analytical consumption.",
        role: "Starts the decision layer by precomputing useful summaries.",
        failureModes: ["View definition drifts from schema", "Refresh is slow", "Counts do not reconcile with Silver"],
        kpis: ["Refresh duration", "View accuracy", "Query latency improvement"],
        strategicMeaning: "Makes analytics fast enough to use interactively."
      },
      {
        file: "database/migrations/003_refine_constraints.sql",
        label: "Constraint refinement migration",
        layer: "Trust",
        purpose: "Tighten data rules and improve structural integrity.",
        takesIn: "Existing Bronze and Silver tables.",
        produces: "Stronger constraints and safer data contracts.",
        role: "Protects the model against invalid or ambiguous records.",
        failureModes: ["Existing data violates the new constraint", "Constraint blocks legitimate late-arriving data"],
        kpis: ["Constraint violation rate", "Data quality defect rate", "Late-arrival handling success"],
        strategicMeaning: "Raises confidence in the model as the project matures."
      },
      {
        file: "database/migrations/004_gold_enhancements.sql",
        label: "Gold enhancements migration",
        layer: "Gold",
        purpose: "Enrich analytics outputs with participant counts, top-level counts, and timing fields.",
        takesIn: "Existing story metrics model and Silver lineage.",
        produces: "A richer story_metrics view and performance-supporting indexes.",
        role: "Makes the Gold layer more decision useful and more performant.",
        failureModes: ["View refresh breaks", "Extra metrics do not reconcile", "Index is missing for trending path"],
        kpis: ["Trending query latency", "Metric completeness", "Refresh stability"],
        strategicMeaning: "Improves the value density of the analytics layer."
      }
    ]
  },
  {
    title: "Frontend",
    items: [
      {
        file: "frontend/src/pages/TrendingPage.tsx",
        label: "Trending landing page",
        layer: "Consume",
        purpose: "Show ranked stories and help the learner see what is emerging now.",
        takesIn: "Trending API responses.",
        produces: "A ranked list of stories with score, author, and time context.",
        role: "Turns Gold metrics into an interactive attention view.",
        failureModes: ["Pagination breaks", "Empty state is confusing", "Trending scores render incorrectly"],
        kpis: ["Page load time", "Ranking refresh freshness", "Interaction success rate"],
        strategicMeaning: "Makes the Gold layer visible as a business opportunity surface."
      },
      {
        file: "frontend/src/pages/StoryPage.tsx",
        label: "Story detail page",
        layer: "Consume",
        purpose: "Present one story with metrics and the full discussion tree.",
        takesIn: "Story tree and story metrics API responses.",
        produces: "A combined narrative of story context, engagement, and depth.",
        role: "Lets the learner inspect one story as a full analytical object.",
        failureModes: ["Story metadata does not match tree", "Metrics panel lags behind tree data", "Deep trees feel slow"],
        kpis: ["Story page latency", "Tree render smoothness", "Metrics panel reliability"],
        strategicMeaning: "Connects the analytical backend to a human decision workflow."
      },
      {
        file: "frontend/src/components/story/CommentNode.tsx",
        label: "Recursive comment node",
        layer: "Consume",
        purpose: "Render each comment and its children recursively.",
        takesIn: "A comment node plus nested child nodes.",
        produces: "A readable thread segment with collapse state and depth styling.",
        role: "Shows how hierarchy survives the full journey from raw data to UI.",
        failureModes: ["Deep recursion slows rendering", "Collapse state is lost", "Reply nesting is visually ambiguous"],
        kpis: ["Scroll smoothness", "Render performance", "Expand/collapse success rate"],
        strategicMeaning: "Makes the comment hierarchy understandable to a human eye."
      }
    ]
  },
  {
    title: "Operations and data platform",
    items: [
      {
        file: "backend/src/lib/metrics.ts",
        label: "Backend metrics registry",
        layer: "Observability",
        purpose: "Define the core Prometheus metrics emitted by the backend.",
        takesIn: "Runtime request and cache events.",
        produces: "Counters and histograms for requests, cache, and errors.",
        role: "Provides the numbers that power monitoring dashboards and alerts.",
        failureModes: ["Counters are never incremented", "Labels are inconsistent", "Histogram buckets do not match latency needs"],
        kpis: ["Request volume", "Error rate", "Cache hit ratio", "Latency distribution"],
        strategicMeaning: "Transforms runtime behavior into something a strategist can monitor."
      },
      {
        file: "config/prometheus.yml",
        label: "Prometheus scrape config",
        layer: "Operations",
        purpose: "Tell Prometheus where to fetch metrics from.",
        takesIn: "Target definitions and scrape intervals.",
        produces: "Monitoring ingestion rules for the backend.",
        role: "Connects the app to the monitoring stack.",
        failureModes: ["Wrong scrape target", "Metrics not scraped often enough", "Prometheus cannot reach the backend"],
        kpis: ["Scrape success", "Scrape interval adherence", "Observability coverage"],
        strategicMeaning: "Keeps the monitoring system pointed at the right data source."
      },
      {
        file: "docker-compose.yml",
        label: "Local platform topology",
        layer: "Operations",
        purpose: "Run PostgreSQL, Redis, Prometheus, Grafana, and the app stack locally.",
        takesIn: "Service definitions and environment settings.",
        produces: "A reproducible local data platform.",
        role: "Creates the environment used to learn, test, and operate the project.",
        failureModes: ["Port collisions", "Service startup order issues", "Missing volumes or env vars"],
        kpis: ["Local startup success", "Dependency availability", "Reproducibility"],
        strategicMeaning: "Makes the whole system visible and testable on a laptop."
      }
    ]
  }
];

const glossaryEntries = [
  { term: "AI-ready data", definition: "Data that is structured, trustworthy, and fresh enough to power analytics or models without a lot of manual cleanup.", strategicMeaning: "This is the end state the project is aiming for." },
  { term: "Bronze", definition: "The raw capture layer that preserves source payloads as they arrived.", strategicMeaning: "Keeps the original evidence for replay and audit." },
  { term: "Silver", definition: "The cleaned and normalized layer where raw records become usable entities.", strategicMeaning: "Creates trust in the data model." },
  { term: "Gold", definition: "The curated analytic layer optimized for fast decisions and dashboards.", strategicMeaning: "Turns trusted data into action-ready summaries." },
  { term: "Lineage", definition: "The path data takes from source through each transformation step.", strategicMeaning: "Lets you explain where a metric came from." },
  { term: "Closure table", definition: "A table that stores ancestor-descendant relationships for every comment pair.", strategicMeaning: "Makes deep thread queries fast and reliable." },
  { term: "Materialized view", definition: "A stored query result that can be refreshed when the underlying data changes.", strategicMeaning: "Speeds up repeated analytics queries." },
  { term: "Idempotency", definition: "A property that lets the same job run more than once without creating duplicates.", strategicMeaning: "Makes ingestion safe to retry." },
  { term: "Freshness", definition: "How recently the data reflects the source system.", strategicMeaning: "Shows whether the data is good enough for current decisions." },
  { term: "Cache hit ratio", definition: "The share of requests that were served from cache instead of re-querying the database.", strategicMeaning: "Indicates speed and efficiency of the serving layer." },
  { term: "Readiness probe", definition: "A health check that confirms dependencies like PostgreSQL and Redis are ready.", strategicMeaning: "Prevents traffic from hitting a system that cannot serve correctly." },
  { term: "Liveness probe", definition: "A simple health check that confirms the process is still alive.", strategicMeaning: "Helps orchestration restart a dead service." },
  { term: "Bounded concurrency", definition: "Limiting how many items are fetched or processed at once.", strategicMeaning: "Prevents the pipeline from overwhelming its dependencies." },
  { term: "Exponential backoff", definition: "Waiting longer between retries after each failure.", strategicMeaning: "Reduces pressure on unstable external services." },
  { term: "Trend score", definition: "A score that combines story popularity and time decay.", strategicMeaning: "Highlights what is rising now, not just what is large." },
  { term: "Participant count", definition: "The number of distinct users contributing comments on a story.", strategicMeaning: "Measures how broadly a story is engaging people." }
];

const metricDefinitions = [
  {
    name: "http_request_duration_seconds",
    meaning: "How long backend requests take to finish.",
    whyItMatters: "Shows whether the service is fast enough for interactive use.",
    howToRead: "Lower is better; watch the long tail and p95 behavior.",
    source: "backend/src/lib/metrics.ts"
  },
  {
    name: "http_requests_total",
    meaning: "How many requests the backend has handled.",
    whyItMatters: "Shows traffic volume and helps spot spikes or drops.",
    howToRead: "Compare by route and status code.",
    source: "backend/src/lib/metrics.ts"
  },
  {
    name: "cache_hits_total",
    meaning: "How often cached data was served instead of a fresh query.",
    whyItMatters: "High hits usually mean better performance and lower database load.",
    howToRead: "Watch the trend by key type such as story tree or trending.",
    source: "backend/src/lib/metrics.ts and cache-aware routes"
  },
  {
    name: "cache_misses_total",
    meaning: "How often the backend had to fetch fresh data because the cache did not have it.",
    whyItMatters: "Too many misses can mean poor caching or very volatile data.",
    howToRead: "Compare against hits; sudden miss spikes deserve attention.",
    source: "backend/src/lib/metrics.ts and cache-aware routes"
  },
  {
    name: "api_errors_total",
    meaning: "How many API errors were returned to clients.",
    whyItMatters: "Shows whether users and tools are receiving reliable responses.",
    howToRead: "A rising count means investigate route failures or downstream dependencies.",
    source: "backend/src/lib/metrics.ts and error handling"
  }
];

const helperModuleCatalog = [
  {
    file: "backend/src/config.ts",
    label: "Backend config loader",
    layer: "Foundation",
    purpose: "Load and validate backend environment variables using a schema.",
    takesIn: "Process environment values.",
    produces: "Typed AppConfig object.",
    role: "Makes runtime configuration safe and predictable.",
    failureModes: ["Missing DATABASE_URL", "Invalid PORT value", "Unsupported NODE_ENV"],
    kpis: ["Config load success", "Environment completeness", "Startup failure rate"],
    strategicMeaning: "Turns environment setup into a reliable contract for the backend."
  },
  {
    file: "backend/src/db/pool.ts",
    label: "PostgreSQL pool manager",
    layer: "Foundation",
    purpose: "Create and reuse a shared PostgreSQL connection pool.",
    takesIn: "Validated backend config.",
    produces: "Live pg Pool instance.",
    role: "Provides durable database access to request handlers and startup checks.",
    failureModes: ["Connection timeout", "Pool error event", "Resource leak if not closed"],
    kpis: ["Connection success", "Pool stability", "DB timeout rate"],
    strategicMeaning: "Keeps database connectivity efficient and reusable."
  },
  {
    file: "backend/src/redis/client.ts",
    label: "Redis client manager",
    layer: "Foundation",
    purpose: "Create and reuse a shared Redis connection.",
    takesIn: "Validated backend config.",
    produces: "Live Redis client.",
    role: "Provides cache access and readiness checks.",
    failureModes: ["Redis connection error", "Client not ready", "Reconnect failures"],
    kpis: ["Cache availability", "Redis error rate", "Readiness success"],
    strategicMeaning: "Keeps the cache and operational checks available to the service."
  },
  {
    file: "backend/src/errors.ts",
    label: "Application error handling",
    layer: "Operations",
    purpose: "Map thrown errors to consistent API responses and metrics.",
    takesIn: "Errors thrown by routes or lower-level code.",
    produces: "Structured error responses plus error counters.",
    role: "Keeps the user-facing contract understandable and measurable.",
    failureModes: ["Unknown errors default to 500", "Sensitive detail leaks in production", "Error metric undercounts"],
    kpis: ["Error rate", "4xx/5xx mix", "Alerting signal quality"],
    strategicMeaning: "Makes failures visible and explainable instead of silent."
  },
  {
    file: "backend/src/lib/logger.ts",
    label: "Backend logger",
    layer: "Operations",
    purpose: "Emit structured backend logs.",
    takesIn: "Request context, app events, and errors.",
    produces: "Structured JSON logs.",
    role: "Supports debugging and incident analysis.",
    failureModes: ["Logs are too terse", "Context is missing", "Noise drowns signal"],
    kpis: ["Log usefulness", "Trace completeness", "Debug turnaround time"],
    strategicMeaning: "Makes backend behavior readable when something goes wrong."
  },
  {
    file: "backend/src/plugins/types.ts",
    label: "Fastify type augmentation",
    layer: "Foundation",
    purpose: "Tell TypeScript about injected Fastify instance properties.",
    takesIn: "Plugin-provided db and redis fields.",
    produces: "Typed FastifyInstance extension contract.",
    role: "Keeps handler code type-safe when using app.db and app.redis.",
    failureModes: ["Type definitions drift from runtime", "Plugin contract changes", "Missing augmentation breaks builds"],
    kpis: ["Type safety coverage", "Build stability", "Plugin contract consistency"],
    strategicMeaning: "Prevents invisible interface drift between runtime and code."
  },
  {
    file: "workers/src/config.ts",
    label: "Worker config loader",
    layer: "Foundation",
    purpose: "Load and validate worker environment variables.",
    takesIn: "Process environment values.",
    produces: "Typed WorkerConfig object.",
    role: "Controls ingestion timing, concurrency, and source endpoints.",
    failureModes: ["Bad retry settings", "Missing HN base URL", "Invalid connection string"],
    kpis: ["Config load success", "Worker startup success", "Runtime parameter correctness"],
    strategicMeaning: "Makes worker behavior reproducible and safe to tune."
  },
  {
    file: "workers/src/ingestion/backoff.ts",
    label: "Backoff utility",
    layer: "Bronze support",
    purpose: "Calculate retry wait times and sleep between attempts.",
    takesIn: "Attempt number and delay boundaries.",
    produces: "Wait duration in milliseconds.",
    role: "Reduces pressure on the upstream API during failure bursts.",
    failureModes: ["Backoff too aggressive", "Backoff too slow", "Jitter too narrow"],
    kpis: ["Retry spacing", "Upstream pressure reduction", "Recovery success rate"],
    strategicMeaning: "Makes retries safer for both the system and the source API."
  },
  {
    file: "workers/src/ingestion/idempotencyStore.ts",
    label: "Idempotency store",
    layer: "Bronze support",
    purpose: "Track which ingestion keys have already been processed.",
    takesIn: "Idempotency keys and TTL values.",
    produces: "Presence/absence answers for replay-safe processing.",
    role: "Prevents duplicate ingestion side effects when the same work repeats.",
    failureModes: ["Key expiry too short", "Store not consulted", "Collision in key design"],
    kpis: ["Duplicate suppression rate", "Replay safety", "Key expiry correctness"],
    strategicMeaning: "Protects the Bronze layer from accidental duplication."
  },
  {
    file: "workers/src/ingestion/types.ts",
    label: "Ingestion type contracts",
    layer: "Foundation",
    purpose: "Define the job and payload shapes used by ingestion and persistence.",
    takesIn: "None; it is a shared type reference.",
    produces: "Typed interfaces for jobs, HN items, and raw records.",
    role: "Documents the shape of data moving through the worker pipeline.",
    failureModes: ["Types drift from payload reality", "Shared contracts become outdated"],
    kpis: ["Type alignment", "Payload contract stability", "Compile-time safety"],
    strategicMeaning: "Keeps the movement of data explicit and inspectable."
  },
  {
    file: "frontend/src/api/client.ts",
    label: "Frontend API client",
    layer: "Consume",
    purpose: "Call backend routes and normalize error handling for the UI.",
    takesIn: "Route path plus query parameters.",
    produces: "Parsed API responses or typed client errors.",
    role: "Connects the UI to the backend in a predictable way.",
    failureModes: ["Bad base URL", "Server returns non-JSON error", "Route contract changes"],
    kpis: ["API call success", "Client-side error rate", "Response parsing reliability"],
    strategicMeaning: "Turns the API into a dependable interface for the learner view."
  },
  {
    file: "frontend/src/api/hooks.ts",
    label: "React Query hooks",
    layer: "Consume",
    purpose: "Wrap API client calls in reusable query hooks.",
    takesIn: "Query keys and optional route parameters.",
    produces: "Cached, reactive query state for components.",
    role: "Keeps data loading and caching behavior consistent in the UI.",
    failureModes: ["Query key mismatch", "Stale data persists too long", "Hook returned data shape changes"],
    kpis: ["Query hit rate", "Refetch behavior", "Staleness window compliance"],
    strategicMeaning: "Makes the frontend a consumer of stable data contracts instead of raw fetch calls."
  },
  {
    file: "frontend/src/api/queryClient.ts",
    label: "React Query client config",
    layer: "Consume",
    purpose: "Set shared caching and retry policies for the frontend.",
    takesIn: "Global query behavior options.",
    produces: "Configured QueryClient instance.",
    role: "Shapes how often the UI refreshes and how aggressively it retries.",
    failureModes: ["Stale time too long", "Retry policy too noisy", "Cache eviction too aggressive"],
    kpis: ["UI cache effectiveness", "Retry behavior", "Perceived freshness"],
    strategicMeaning: "Balancing responsiveness and freshness is what makes the learner experience feel stable."
  },
  {
    file: "frontend/src/api/types.ts",
    label: "Frontend API response types",
    layer: "Consume",
    purpose: "Describe the response shapes used by the UI.",
    takesIn: "Nothing at runtime; it is a compile-time contract.",
    produces: "Typed StoryTree, StoryMetrics, and Trending response models.",
    role: "Documents what the frontend expects to receive from the backend.",
    failureModes: ["Backend response shape diverges", "Fields are renamed", "Optionality is misunderstood"],
    kpis: ["Type alignment", "Compile-time safety", "API contract clarity"],
    strategicMeaning: "Keeps the UI aligned with the analytics contract."
  },
  {
    file: "frontend/src/utils/time.ts",
    label: "Time formatting helpers",
    layer: "Consume support",
    purpose: "Format timestamps into readable relative labels and hostnames.",
    takesIn: "Unix timestamps and URLs.",
    produces: "Human-readable strings for the UI.",
    role: "Improves readability without changing underlying data.",
    failureModes: ["Invalid URL parsing", "Time math edge cases", "Null handling is too coarse"],
    kpis: ["Label accuracy", "Display clarity", "Fallback behavior"],
    strategicMeaning: "Makes raw timing data easier for a learner to interpret."
  }
];

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeFile(relativePath, content) {
  const filePath = path.join(outRoot, relativePath);
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, content, "utf8");
}

function toPosix(p) {
  return p.split(path.sep).join("/");
}

function collectFiles(rootPath) {
  const absolute = path.join(repoRoot, rootPath);
  if (!fs.existsSync(absolute)) {
    return [];
  }

  const stat = fs.statSync(absolute);
  if (stat.isFile()) {
    return [{ path: rootPath, mtimeMs: stat.mtimeMs }];
  }

  const files = [];
  const stack = [absolute];

  while (stack.length > 0) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") {
        continue;
      }
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(entryPath);
      } else {
        const relative = toPosix(path.relative(repoRoot, entryPath));
        const entryStat = fs.statSync(entryPath);
        files.push({ path: relative, mtimeMs: entryStat.mtimeMs });
      }
    }
  }

  return files;
}

function safeGitShortSha() {
  try {
    return execSync("git rev-parse --short HEAD", {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"]
    })
      .toString("utf8")
      .trim();
  } catch {
    return "unknown";
  }
}

function markdownTable(rows) {
  const header = "| ID | Layer | Module | Purpose | Takes In | Produces | Role |";
  const sep = "|---|---|---|---|---|---|---|";
  const body = rows
    .map((m) => {
      return `| ${m.id} | ${m.layer} | ${m.module} | ${m.purpose} | ${m.takesIn} | ${m.produces} | ${m.role} |`;
    })
    .join("\n");
  return [header, sep, body].join("\n");
}

function formatList(items) {
  return items.map((item) => `- ${item}`).join("\n");
}

function formatSectionCatalog(section) {
  const entries = section.items
    .map((item) => {
      return `### ${item.file} - ${item.label}

- Layer: ${item.layer}
- Purpose: ${item.purpose}
- Takes in: ${item.takesIn}
- Produces: ${item.produces}
- Role in flow: ${item.role}
- Failure modes: ${item.failureModes.join("; ")}
- KPI mapping: ${item.kpis.join("; ")}
- Strategic meaning: ${item.strategicMeaning}
`;
    })
    .join("\n");

  return `## ${section.title}

${entries}`;
}

function formatSectionDeepDive(section) {
  const entries = section.items
    .map((item) => {
      return `## ${item.file} - ${item.label}

- Layer: ${item.layer}
- Purpose: ${item.purpose}
- Takes in: ${item.takesIn}
- Produces: ${item.produces}
- Role in flow: ${item.role}

### Failure modes to watch
${formatList(item.failureModes)}

### KPI mapping
${formatList(item.kpis)}

### Why this matters
- ${item.strategicMeaning}

### First places to look when it breaks
- Check the dependency that feeds this file group.
- Compare the expected input contract with the actual data shape.
- Review the KPI that best signals this file group is under stress.
`;
    })
    .join("\n");

  return `## ${section.title}

${entries}`;
}

function renderHelperCatalog() {
  const rows = helperModuleCatalog
    .map((item) => `| ${item.file} | ${item.layer} | ${item.label} | ${item.purpose} | ${item.takesIn} | ${item.produces} | ${item.role} |`)
    .join("\n");

  return `## Helper Modules (File-by-File)

These are the smaller support files that keep the system stable and understandable. Each one either prepares input, protects a boundary, or makes the output easier to read.

| File | Layer | Label | Purpose | Takes In | Produces | Role |
|---|---|---|---|---|---|---|
${rows}
`;
}

function renderHelperDeepDives() {
  return `## Helper Modules (File-by-File)

Think of these as the support wiring for the core pipeline. The questions to ask are simple: what does this file accept, what does it create, and how does that help the data move safely from source to insight?

${helperModuleCatalog
    .map((item) => `### ${item.file} - ${item.label}

- Layer: ${item.layer}
- Purpose: ${item.purpose}
- Takes in: ${item.takesIn}
- Produces: ${item.produces}
- Role in flow: ${item.role}

### In the journey
- It receives: ${item.takesIn}
- It creates: ${item.produces}
- It helps the end-to-end flow by: ${item.strategicMeaning}

### Failure modes to watch
${formatList(item.failureModes)}

### KPI mapping
${formatList(item.kpis)}

### Why this matters
- ${item.strategicMeaning}
`)
  .join("\n")}
`;
}

function classifyChangeTheme(files) {
  const themes = new Set();

  if (files.some((file) => file.startsWith("backend/") || file.startsWith("workers/"))) {
    themes.add("the data pipeline and serving behavior");
  }
  if (files.some((file) => file.startsWith("database/"))) {
    themes.add("the data model and trust layer");
  }
  if (files.some((file) => file.startsWith("frontend/"))) {
    themes.add("the learner-facing experience");
  }
  if (files.some((file) => file.startsWith("docs/") || file === "README.md")) {
    themes.add("the project explanation and learning path");
  }
  if (files.some((file) => file.startsWith("scripts/") || file.startsWith(".github/") || file === "package.json" || file === ".gitignore")) {
    themes.add("automation and maintainability");
  }

  return Array.from(themes);
}

function getLatestCommitDelta() {
  try {
    const sha = safeGitShortSha();
    const subject = execSync("git log -1 --pretty=%s", {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"]
    })
      .toString("utf8")
      .trim();

    const files = execSync("git diff-tree --no-commit-id --name-only -r HEAD", {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"]
    })
      .toString("utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    return {
      sha,
      subject,
      files,
      themes: classifyChangeTheme(files)
    };
  } catch {
    return {
      sha: safeGitShortSha(),
      subject: "Unavailable",
      files: [],
      themes: ["No commit metadata available"]
    };
  }
}

function generateLearnerIndex(context) {
  return `# ThreadForge Learning Hub Index (Local)

This local learning pack is generated for non-developer understanding of architecture and data flow.

## How to refresh

- Run: \`npm run learning:generate\`
- Validate freshness: \`npm run learning:check\`

## Navigation

1. Start Here (20-minute guided path): [START-HERE.md](START-HERE.md)
2. System architecture: [diagrams/system-architecture.md](diagrams/system-architecture.md)
3. Medallion flow: [diagrams/medallion-flow.md](diagrams/medallion-flow.md)
4. Process sequences: [diagrams/process-sequences.md](diagrams/process-sequences.md)
5. Entity relations: [diagrams/entity-relationships.md](diagrams/entity-relationships.md)
6. Module handoff catalog: [generated/module-catalog.md](generated/module-catalog.md)
7. Deep module handoffs: [generated/module-deep-dives.md](generated/module-deep-dives.md)
8. Business glossary: [generated/glossary.md](generated/glossary.md)
9. Metric definitions: [generated/metric-definitions.md](generated/metric-definitions.md)
10. Change delta: [generated/change-delta.md](generated/change-delta.md)
11. Dashboard blueprint: [dashboards/learner-dashboard.md](dashboards/learner-dashboard.md)
12. Source lineage index: [generated/file-lineage.json](generated/file-lineage.json)
13. Generation context: [generated/system-context.json](generated/system-context.json)

## Current generation context

- Generated at: ${context.generatedAt}
- Source latest change time: ${new Date(context.sourceLatestMtimeMs).toISOString()}
- Git revision: ${context.gitSha}
`;
}

function generateStartHereGuide() {
  return `# Start Here: 20-Minute Learning Path

This guide is for a non-developer, data-strategist lens. It helps you understand what the system does, how data moves, and why each part matters.

## Session goal

By the end of 20 minutes, you should be able to explain:

- what enters the system,
- how it becomes AI-ready data,
- what outputs are produced,
- and where to look when quality or reliability drops.

## Minute 0-3: Big Picture

Open [diagrams/system-architecture.md](diagrams/system-architecture.md).

Focus on these questions:

- Where does source data come from?
- Which components transform data vs serve data?
- Where are reliability and monitoring handled?

Expected takeaway:

- You can name the end-to-end chain from Hacker News API to frontend insights.

## Minute 3-8: Medallion Strategy in Practice

Open [diagrams/medallion-flow.md](diagrams/medallion-flow.md).

Focus on these questions:

- What is captured in Bronze?
- What quality guarantees are added in Silver?
- What decision-ready layer is produced in Gold?

Expected takeaway:

- You can explain Bronze = evidence, Silver = trust, Gold = decisions.

## Minute 8-12: Journey of One Story Thread

Open [diagrams/process-sequences.md](diagrams/process-sequences.md).

Focus on these questions:

- What happens first, second, and third?
- Where are retries and persistence happening?
- Which steps feed APIs used by humans?

Expected takeaway:

- You can narrate one complete flow: ingest -> persist -> transform -> serve -> consume.

## Minute 12-15: Data Model Understanding

Open [diagrams/entity-relationships.md](diagrams/entity-relationships.md).

Focus on these questions:

- Which tables represent people, stories, comments, and hierarchy?
- How are relationships represented for deep thread analytics?

Expected takeaway:

- You can identify how thread structure is retained for analysis and AI features.

## Minute 15-18: Module-Level Handoffs

Open [generated/module-catalog.md](generated/module-catalog.md), then [generated/module-deep-dives.md](generated/module-deep-dives.md).

Focus on these questions:

- For each major block: what goes in, what comes out, why it exists?
- Which module would you inspect first for data quality issues?

Expected takeaway:

- You can map each major module to a strategic data responsibility.

## Minute 18-20: Vocabulary and Change Awareness

Open [generated/glossary.md](generated/glossary.md), [generated/metric-definitions.md](generated/metric-definitions.md), and [generated/change-delta.md](generated/change-delta.md).

Focus on these questions:

- What words matter most in this project, and what do they mean in plain language?
- Which metrics describe health, trust, speed, and business value?
- What changed in the latest commit, and why does it matter strategically?

Expected takeaway:

- You can speak the project language and understand the latest directional change.

## Bonus: Operational Decision Lens

Open [dashboards/learner-dashboard.md](dashboards/learner-dashboard.md).

Focus on these questions:

- Which indicators prove pipeline health?
- Which indicators prove data trust?
- Which indicators prove business insight value?

Expected takeaway:

- You can describe what to monitor before trusting analytics for AI or business action.

## Fast self-check

If you can answer these, you are ready for deeper exploration:

1. What is the difference between Bronze and Silver in this project?
2. Why does Gold exist if Silver already has normalized data?
3. Which module controls ingestion reliability most directly?
4. Which artifacts would you check first when metrics look wrong?

## Keep it current

Regenerate learning assets whenever code changes:

- Run: \`npm run learning:generate\`
- Validate: \`npm run learning:check\`

This Start Here guide is generated, so it remains part of your living documentation system.
`;
}

function generateArchitectureDiagram() {
  return `# System Architecture

\`\`\`mermaid
graph TD
  A[Hacker News API] --> B[Ingestion Worker]
  B --> C[(Bronze: raw_responses)]
  C --> D[Silver Transform Worker]
  D --> E[(Silver: users, stories, comments, closure)]
  E --> F[(Gold: story_metrics view)]
  E --> G[Backend API]
  F --> G
  G --> H[Redis Cache]
  G --> I[Frontend UI]
  G --> J[Prometheus /metrics]
  J --> K[Grafana Dashboards]
\`\`\`

## Reading guide

- Upstream source is Hacker News API.
- Workers create and refine data in medallion layers.
- Backend serves analytical APIs and emits telemetry.
- Frontend is the interpretation surface for humans.
`;
}

function generateMedallionDiagram() {
  return `# Medallion Data Flow

\`\`\`mermaid
flowchart LR
  subgraph Bronze[Bronze Layer - Capture]
    B1["fetchTree.ts<br/>Recursive API pull"]
    B2["pgRawSink.ts<br/>Idempotent insert"]
    B3[(raw_responses)]
    B1 --> B2 --> B3
  end

  subgraph Silver[Silver Layer - Trust]
    S1["silverWorker.ts<br/>Queue consumer"]
    S2["hnItemParser.ts<br/>Type mapping"]
    S3["closureBuilder.ts<br/>Hierarchy lineage"]
    S4[(users/stories/comments/comment_closure)]
    S1 --> S2 --> S3 --> S4
  end

  subgraph Gold[Gold Layer - Insights]
    G1[(story_metrics MV)]
  end

  B3 --> S1
  S4 --> G1
\`\`\`

## Layer semantics

- Bronze: preserve source truth with minimal assumptions.
- Silver: enforce quality, structure, and relational consistency.
- Gold: optimize for analytical consumption and decision speed.
`;
}

function generateSequenceDiagram() {
  return `# Process Sequences

\`\`\`mermaid
sequenceDiagram
  participant Scheduler
  participant Ingest as Ingestion Worker
  participant Bronze as Bronze DB
  participant Transform as Silver Worker
  participant Silver as Silver DB
  participant Gold as Gold View
  participant API as Backend API
  participant UI as Frontend

  Scheduler->>Ingest: Start story fetch job
  Ingest->>Ingest: Recursive fetch + retries + backoff
  Ingest->>Bronze: Write raw_responses (idempotent)
  Bronze-->>Transform: Queue transform trigger
  Transform->>Silver: Parse and upsert entities
  Transform->>Silver: Build closure lineage
  Transform->>Gold: Refresh story_metrics
  UI->>API: Request trending/story/tree/metrics
  API->>Silver: Query detailed thread data
  API->>Gold: Query aggregated metrics
  API-->>UI: Return analytics-ready payloads
\`\`\`

## Strategic meaning

- Data first becomes durable, then trustworthy, then decision-ready.
- APIs consume both Silver (detail) and Gold (aggregate) for balanced insight.
`;
}

function generateErDiagram() {
  return `# Entity Relationships

\`\`\`mermaid
erDiagram
  USERS ||--o{ STORIES : authors
  USERS ||--o{ COMMENTS : writes
  STORIES ||--o{ COMMENTS : contains
  COMMENTS ||--o{ COMMENT_CLOSURE : ancestor
  COMMENTS ||--o{ COMMENT_CLOSURE : descendant
  STORIES ||--|| STORY_METRICS : summarized_by
\`\`\`

## Interpretation

- Comments carry hierarchy via closure table, enabling deep tree analytics.
- Story metrics summarize story-level behavior for fast ranking and dashboards.
`;
}

function generateModuleCatalog() {
  return `# Module Handoff Catalog (Generated)

${handoffSections.map((section) => formatSectionCatalog(section)).join("\n\n")}

${renderHelperCatalog()}
`;
}

function generateDeepDives() {
  return `# Module Deep Dives (Generated)

${handoffSections.map((section) => formatSectionDeepDive(section)).join("\n\n")}

${renderHelperDeepDives()}
`;
}

function generateGlossary() {
  const body = glossaryEntries
    .map((entry) => {
      return `| ${entry.term} | ${entry.definition} | ${entry.strategicMeaning} |`;
    })
    .join("\n");

  return `# Business Glossary (Generated)

| Term | Plain-language definition | Why it matters |
|---|---|---|
${body}

## How to use this page

- Read the term first.
- Read the plain-language definition next.
- Use the last column to connect the term to strategy.
`;
}

function generateMetricDefinitions() {
  const body = metricDefinitions
    .map((metric) => {
      return `| ${metric.name} | ${metric.meaning} | ${metric.whyItMatters} | ${metric.howToRead} | ${metric.source} |`;
    })
    .join("\n");

  return `# Metric Definitions (Generated)

| Metric | What it measures | Why it matters | How to read it | Source |
|---|---|---|---|---|
${body}

## Reading pattern

- Start with the metric name.
- Check whether it tells you about speed, trust, reliability, or usage.
- Compare it with related metrics instead of reading it in isolation.
`;
}

function generateChangeDelta() {
  const delta = getLatestCommitDelta();
  const fileList = delta.files.length > 0
    ? delta.files.map((file) => `- ${file}`).join("\n")
    : "- No changed files found for the latest commit.";
  const themeList = delta.themes.map((theme) => `- ${theme}`).join("\n");

  return `# Change Delta (Generated)

This page explains the latest commit in plain language.

## Latest commit

- Commit: ${delta.sha}
- Summary: ${delta.subject}

## Files changed

${fileList}

## Strategic themes

${themeList}

## What this means strategically

- If the change touched documentation or README files, the project is becoming easier to learn and hand off.
- If the change touched workers or backend routes, the data product is improving in capture, trust, or serving behavior.
- If the change touched database migrations, the trust layer or analytic model is being strengthened.
- If the change touched automation or CI, the learning system and delivery process become more reliable over time.

## How to use this page

- Read it after each commit.
- Treat it as the plain-English version of the latest technical change.
- Use it to answer: what changed, and why should a data strategist care?
`;
}

function generateDashboardBlueprint() {
  return `# Learner Dashboard Blueprint

## Panel 1: Pipeline Health
- Questions answered: Is ingestion running reliably and at expected throughput?
- Metrics: request counts, job success/failure, queue depth, end-to-end job duration.
- Decision use: detect pipeline degradation early.

## Panel 2: Data Quality Signals
- Questions answered: Is data fresh, complete, and deduplicated?
- Metrics: freshness lag, duplicate suppression count, null/parse failure rates.
- Decision use: trust calibration before analytics or model usage.

## Panel 3: API Reliability
- Questions answered: Are APIs stable and responsive for consumers?
- Metrics: latency percentiles, error rates, cache hit/miss ratio, readiness failures.
- Decision use: prioritize reliability fixes before feature expansion.

## Panel 4: Business Insight KPIs
- Questions answered: Which stories and thread dynamics are emerging now?
- Metrics: trending score distribution, participant counts, top-level participation, depth profile.
- Decision use: identify influential discussions and engagement patterns.
`;
}

function buildLineageIndex() {
  const grouped = {
    bronze: [
      "workers/src/ingestion/fetchTree.ts",
      "workers/src/ingestion/pgRawSink.ts",
      "workers/src/ingestion/backoff.ts",
      "workers/src/ingestion/idempotencyStore.ts",
      "workers/src/ingestion/types.ts",
      "database/migrations/001_initial_bronze_silver.sql"
    ],
    silver: [
      "workers/src/transform/silverWorker.ts",
      "workers/src/transform/hnItemParser.ts",
      "workers/src/transform/closureBuilder.ts"
    ],
    gold: [
      "database/migrations/002_gold_views.sql",
      "database/migrations/004_gold_enhancements.sql"
    ],
    serve: [
      "backend/src/routes/storyTree.ts",
      "backend/src/routes/storyMetrics.ts",
      "backend/src/routes/trending.ts",
      "backend/src/lib/treeAssembler.ts",
      "backend/src/lib/metrics.ts"
    ],
    consume: [
      "frontend/src/pages/TrendingPage.tsx",
      "frontend/src/pages/StoryPage.tsx",
      "frontend/src/components/story/CommentNode.tsx"
    ],
    helper: [
      "backend/src/config.ts",
      "backend/src/db/pool.ts",
      "backend/src/redis/client.ts",
      "backend/src/errors.ts",
      "backend/src/lib/logger.ts",
      "backend/src/plugins/types.ts",
      "workers/src/config.ts",
      "frontend/src/api/client.ts",
      "frontend/src/api/hooks.ts",
      "frontend/src/api/queryClient.ts",
      "frontend/src/api/types.ts",
      "frontend/src/utils/time.ts"
    ],
    operations: [
      "backend/src/routes/metrics.ts",
      "backend/src/routes/health.ts",
      "config/prometheus.yml",
      "docker-compose.yml"
    ]
  };

  const fileStats = {};
  for (const files of Object.values(grouped)) {
    for (const f of files) {
      const abs = path.join(repoRoot, f);
      if (fs.existsSync(abs)) {
        const stat = fs.statSync(abs);
        fileStats[f] = {
          exists: true,
          mtime: new Date(stat.mtimeMs).toISOString()
        };
      } else {
        fileStats[f] = {
          exists: false,
          mtime: null
        };
      }
    }
  }

  return { grouped, fileStats };
}

function main() {
  ensureDir(outRoot);

  const legacyIndexPath = path.join(outRoot, "README.md");
  if (fs.existsSync(legacyIndexPath)) {
    fs.unlinkSync(legacyIndexPath);
  }

  const allFiles = sourceRoots.flatMap((root) => collectFiles(root));
  const sourceLatestMtimeMs = allFiles.reduce((max, item) => Math.max(max, item.mtimeMs), 0);
  const context = {
    generatedAt: new Date().toISOString(),
    sourceLatestMtimeMs,
    gitSha: safeGitShortSha(),
    outputDir: toPosix(outputDir)
  };

  writeFile("INDEX.md", generateLearnerIndex(context));
  writeFile("START-HERE.md", generateStartHereGuide());
  writeFile("diagrams/system-architecture.md", generateArchitectureDiagram());
  writeFile("diagrams/medallion-flow.md", generateMedallionDiagram());
  writeFile("diagrams/process-sequences.md", generateSequenceDiagram());
  writeFile("diagrams/entity-relationships.md", generateErDiagram());
  writeFile("generated/module-catalog.md", generateModuleCatalog());
  writeFile("generated/module-deep-dives.md", generateDeepDives());
  writeFile("generated/glossary.md", generateGlossary());
  writeFile("generated/metric-definitions.md", generateMetricDefinitions());
  writeFile("generated/change-delta.md", generateChangeDelta());
  writeFile("dashboards/learner-dashboard.md", generateDashboardBlueprint());
  writeFile("generated/system-context.json", `${JSON.stringify(context, null, 2)}\n`);

  const lineage = buildLineageIndex();
  writeFile("generated/file-lineage.json", `${JSON.stringify(lineage, null, 2)}\n`);

  console.log(`Generated learning artifacts in ${outputDir}`);
}

main();
