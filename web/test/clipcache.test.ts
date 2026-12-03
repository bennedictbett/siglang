import assert from "node:assert/strict";
import { test } from "node:test";
import { ClipCache } from "../src/clipcache.ts";

function fakeCache(opts: { sizes?: Record<string, number>; fail?: Set<string>; maxBytes?: number } = {}) {
  const calls: string[] = [];
  const cache = new ClipCache({
    maxBytes: opts.maxBytes,
    fetchFn: async (url) => {
      calls.push(url);
      if (opts.fail?.has(url)) return new Response("nope", { status: 404 });
      return new Response(new Uint8Array(opts.sizes?.[url] ?? 10));
    },
    makeUrl: (blob) => `blob:${blob.size}`,
  });
  return { cache, calls };
}

test("get downloads once and returns a blob URL", async () => {
  const { cache, calls } = fakeCache();
  const [a, b] = await Promise.all([cache.get("a.mp4"), cache.get("a.mp4")]);
  assert.equal(a, "blob:10");
  assert.equal(b, "blob:10");
  assert.deepEqual(calls, ["a.mp4"]);
});

test("a failed download falls back to the original URL and can be retried", async () => {
  const { cache, calls } = fakeCache({ fail: new Set(["bad.mp4"]) });
  assert.equal(await cache.get("bad.mp4"), "bad.mp4");
  await cache.get("bad.mp4");
  assert.deepEqual(calls, ["bad.mp4", "bad.mp4"]);
});

test("downloads past the byte budget are streamed instead of cached", async () => {
  const { cache } = fakeCache({ maxBytes: 15, sizes: { "a.mp4": 10, "b.mp4": 10 } });
  assert.equal(await cache.get("a.mp4"), "blob:10");
  assert.equal(await cache.get("b.mp4"), "b.mp4");
});

test("warm fetches each URL once, within the concurrency limit", async () => {
  let active = 0;
  let peak = 0;
  const cache = new ClipCache({
    fetchFn: async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return new Response(new Uint8Array(1));
    },
    makeUrl: () => "blob:x",
  });
  await cache.get("pre.mp4");
  await cache.warm(["pre.mp4", "1", "2", "3", "4", "5", "5"], 2);
  assert.ok(peak <= 2);
  for (const u of ["1", "2", "3", "4", "5"]) assert.equal(await cache.get(u), "blob:x");
});
