import { Registry, Counter, Histogram, collectDefaultMetrics } from "prom-client";

export const register = new Registry();

register.setDefaultLabels({ service: "threadforge-backend" });

collectDefaultMetrics({ register });

export const httpRequestDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route", "status_code"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register]
});

export const httpRequestsTotal = new Counter({
  name: "http_requests_total",
  help: "Total number of HTTP requests",
  labelNames: ["method", "route", "status_code"],
  registers: [register]
});

export const cacheHitsTotal = new Counter({
  name: "cache_hits_total",
  help: "Number of Redis cache hits",
  labelNames: ["key_type"],
  registers: [register]
});

export const cacheMissesTotal = new Counter({
  name: "cache_misses_total",
  help: "Number of Redis cache misses",
  labelNames: ["key_type"],
  registers: [register]
});

export const apiErrorsTotal = new Counter({
  name: "api_errors_total",
  help: "Number of API errors returned to clients",
  labelNames: ["code"],
  registers: [register]
});
