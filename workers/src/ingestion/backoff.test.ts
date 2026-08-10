import { test } from "node:test";
import assert from "node:assert/strict";

import { getExponentialBackoffDelay } from "./backoff";

test("attempt 1 returns a value close to baseMs", () => {
  const result = getExponentialBackoffDelay(1, 400, 8000, 0.2);
  assert.ok(result >= 320 && result <= 480, `Expected ~400ms, got ${result}`);
});

test("delay doubles on each attempt when jitter is 0", () => {
  assert.strictEqual(getExponentialBackoffDelay(1, 100, 100_000, 0), 100);
  assert.strictEqual(getExponentialBackoffDelay(2, 100, 100_000, 0), 200);
  assert.strictEqual(getExponentialBackoffDelay(3, 100, 100_000, 0), 400);
});

test("delay is capped at maxMs", () => {
  assert.strictEqual(getExponentialBackoffDelay(20, 100, 500, 0), 500);
});

test("jitter keeps result within declared ratio bounds", () => {
  const ratio = 0.2;
  const raw = 400; // 100 * 2^2 for attempt=3
  for (let i = 0; i < 200; i++) {
    const r = getExponentialBackoffDelay(3, 100, 100_000, ratio);
    assert.ok(r >= raw * (1 - ratio) && r <= raw * (1 + ratio),
      `${r} outside [${raw * (1 - ratio)}, ${raw * (1 + ratio)}]`);
  }
});

test("result is always a non-negative integer", () => {
  const r = getExponentialBackoffDelay(1, 400, 8000);
  assert.ok(Number.isInteger(r));
  assert.ok(r >= 0);
});

test("attempt 0 handled safely via Math.max", () => {
  assert.strictEqual(getExponentialBackoffDelay(0, 100, 10_000, 0), 100);
});
