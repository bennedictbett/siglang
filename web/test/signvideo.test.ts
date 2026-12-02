import assert from "node:assert/strict";
import { test } from "node:test";
import { manifestGlosses, missingGlosses, parseManifest, planVideoSequence } from "../src/signvideo.ts";

const manifest = parseManifest({
  signer: "Test Signer",
  clips: {
    hello: { src: "hello.mp4", start: 0.2, end: 1.4 },
    "THANK-YOU": { src: "thanks.mp4" },
    NOT: { src: "not.mp4", start: -3, end: 0.1 },
    EVIL: { src: "../secret.mp4" },
    REMOTE: { src: "https://example.com/x.mp4" },
    ABSOLUTE: { src: "/etc/x.mp4" },
    BROKEN: "nope",
    "bad key!": { src: "x.mp4" },
  },
  letters: { a: { src: "letters/a.mp4" }, b: { src: "letters/b.mp4" }, c: { src: "letters/c.mp4" }, Q1: { src: "q.mp4" } },
});

test("parseManifest keeps valid clips and normalises keys", () => {
  assert.equal(manifest.signer, "Test Signer");
  assert.deepEqual(manifestGlosses(manifest), ["HELLO", "NOT", "THANK-YOU"]);
  assert.deepEqual(manifest.clips.get("HELLO"), { src: "hello.mp4", start: 0.2, end: 1.4 });
});

test("parseManifest sanitises trims", () => {
  // negative start -> 0; end (0.1) > start (0) is kept
  assert.deepEqual(manifest.clips.get("NOT"), { src: "not.mp4", start: 0, end: 0.1 });
  assert.deepEqual(manifest.clips.get("THANK-YOU"), { src: "thanks.mp4", start: 0, end: undefined });
});

test("parseManifest rejects unsafe or malformed sources", () => {
  for (const g of ["EVIL", "REMOTE", "ABSOLUTE", "BROKEN", "BAD KEY!"]) assert.equal(manifest.clips.has(g), false, g);
  assert.deepEqual([...manifest.letters.keys()].sort(), ["A", "B", "C"]);
});

test("parseManifest tolerates garbage input", () => {
  for (const raw of [null, undefined, 42, "x", [], {}]) {
    const m = parseManifest(raw);
    assert.equal(m.clips.size, 0);
    assert.equal(m.letters.size, 0);
  }
});

test("plan: known glosses become sign segments in order", () => {
  const plan = planVideoSequence(["hello", "THANK-YOU"], manifest);
  assert.deepEqual(
    plan.map((s) => [s.item, s.label, s.kind]),
    [[0, "HELLO", "sign"], [1, "THANK-YOU", "sign"]],
  );
  assert.equal(plan[0].clip?.src, "hello.mp4");
});

test("plan: unknown word is fingerspelled when every letter has a clip", () => {
  const plan = planVideoSequence(["ABC"], manifest);
  assert.deepEqual(plan.map((s) => [s.item, s.label, s.kind]), [[0, "A", "spelled"], [0, "B", "spelled"], [0, "C", "spelled"]]);
  assert.equal(plan[1].clip?.src, "letters/b.mp4");
});

test("plan: missing letters, digits or hyphens become one missing segment", () => {
  const plan = planVideoSequence(["ABD", "25", "ICE-CREAM"], manifest);
  assert.deepEqual(plan.map((s) => [s.item, s.label, s.kind]), [[0, "ABD", "missing"], [1, "25", "missing"], [2, "ICE-CREAM", "missing"]]);
  assert.ok(plan.every((s) => s.clip === undefined));
  assert.deepEqual(missingGlosses(plan), ["ABD", "25", "ICE-CREAM"]);
});

test("plan: itemOffset keeps segments pointing at the right chip when appending", () => {
  const plan = planVideoSequence(["HELLO", "AB"], manifest, 10);
  assert.deepEqual(plan.map((s) => [s.item, s.label]), [[10, "HELLO"], [11, "A"], [11, "B"]]);
});

test("plan: empty gloss list and empty manifest", () => {
  assert.deepEqual(planVideoSequence([], manifest), []);
  const plan = planVideoSequence(["HELLO"], parseManifest({}));
  assert.deepEqual(plan.map((s) => s.kind), ["missing"]);
});
