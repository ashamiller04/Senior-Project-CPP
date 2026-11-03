import test from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "../supabase/functions/_shared/errors.ts";
import { hasOnlyKeys, isRecord, MAX_REQUEST_BYTES, parseSubmission, readJson, submissionHash } from "../supabase/functions/_shared/validation.ts";
import { submission } from "./helpers.ts";

test("submission envelopes exclude forged identities, scores, and malformed versions", () => {
  const valid = submission();
  assert.deepEqual(parseSubmission(valid), valid);
  assert.equal(parseSubmission({ ...valid, submissionId: valid.submissionId.toUpperCase() }).submissionId, valid.submissionId);
  for (const value of [null, [], {}, { ...valid, userId: "someone-else" }, { ...valid, score: 100 },
    { ...valid, submissionId: "not-a-uuid" }, { ...valid, gameId: "bad/path" }, { ...valid, levelId: "__proto__" },
    { ...valid, levelVersion: 0 }, { ...valid, levelVersion: 1.5 }, { ...valid, levelVersion: 2_147_483_648 },
    { ...valid, answer: [] },
  ]) assert.throws(() => parseSubmission(value), ApiError);
  assert.equal(isRecord(null), false); assert.equal(hasOnlyKeys({ x: 1 }, []), false);
});

test("request hashes ignore object key order and submissionId, but preserve ordered answer data", async () => {
  const a = submission(), b = { ...a, submissionId: crypto.randomUUID(), answer: { placements: (a.answer.placements as object[]).map((p) => Object.fromEntries(Object.entries(p).reverse())) } };
  assert.equal(await submissionHash(a), await submissionHash(b));
  assert.notEqual(await submissionHash(a), await submissionHash({ ...a, answer: { placements: [] } }));
  assert.match(await submissionHash(a), /^[0-9a-f]{64}$/);
});

test("JSON reads accept chunked UTF-8 and reject invalid, absent, or wrongly typed bodies", async () => {
  const valid = new Request("http://localhost", { method: "POST", headers: { "Content-Type": "Application/JSON; charset=utf-8" }, body: '{"name":"é"}' });
  assert.deepEqual(await readJson(valid), { name: "é" });
  for (const r of [
    new Request("http://localhost", { method: "POST", body: "{}" }),
    new Request("http://localhost", { method: "POST", headers: { "Content-Type": "application/json" } }),
    new Request("http://localhost", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" }),
    new Request("http://localhost", { method: "POST", headers: { "Content-Type": "application/json" }, body: new Uint8Array([0xff]) }),
  ]) await assert.rejects(readJson(r), ApiError);
});

test("body limits are enforced with and without a truthful Content-Length", async () => {
  const request = (body: BodyInit, headers: Record<string, string> = {}) => new Request("http://localhost", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body, duplex: "half",
  } as RequestInit);
  for (const r of [request("{}", { "Content-Length": String(MAX_REQUEST_BYTES + 1) }), request('"' + "x".repeat(MAX_REQUEST_BYTES) + '"')]) {
    await assert.rejects(readJson(r), (e: unknown) => e instanceof ApiError && e.status === 413);
  }
  const bytes = new TextEncoder().encode('{"ok":true}');
  assert.deepEqual(await readJson(request(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 4)); c.enqueue(bytes.slice(4)); c.close(); } }))), { ok: true });
  await assert.rejects(readJson(request(new ReadableStream({ start(c) { c.error(new Error("stream failed")); } }))), ApiError);
  await assert.rejects(readJson(request("[".repeat(40) + "0" + "]".repeat(40))), ApiError);
});
