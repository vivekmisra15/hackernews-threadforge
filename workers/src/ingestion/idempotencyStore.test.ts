import { test } from "node:test";
import assert from "node:assert/strict";

import { InMemoryIdempotencyStore } from "./idempotencyStore";

test("returns false for an unknown key", async () => {
  const store = new InMemoryIdempotencyStore();
  assert.strictEqual(await store.has("no-such-key"), false);
});

test("returns true immediately after set", async () => {
  const store = new InMemoryIdempotencyStore();
  await store.set("key", 60);
  assert.strictEqual(await store.has("key"), true);
});

test("returns false after TTL expires", async () => {
  const store = new InMemoryIdempotencyStore();
  await store.set("expiring", 0.001); // 1 ms
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(await store.has("expiring"), false);
});

test("two different keys are independent", async () => {
  const store = new InMemoryIdempotencyStore();
  await store.set("a", 60);
  assert.strictEqual(await store.has("a"), true);
  assert.strictEqual(await store.has("b"), false);
});

test("re-setting a key with a longer TTL keeps it alive", async () => {
  const store = new InMemoryIdempotencyStore();
  await store.set("key", 0.001); // will expire quickly
  await store.set("key", 60);    // reset to 60 seconds
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(await store.has("key"), true);
});
