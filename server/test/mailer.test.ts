import { test } from "node:test";
import assert from "node:assert/strict";

process.env.MONGODB_URI ||= "mongodb://127.0.0.1:1/test";
process.env.JWT_SECRET ||= "test-secret-test-secret-test-secret";
const { deliverVia } = await import("../src/services/mailer.js");
type P = Parameters<typeof deliverVia>[0][number];

const ok = (name: P["name"]): P => ({ name, from: "x", send: async () => ({ messageId: `${name}-1` }) });
const bad = (name: P["name"], msg: string): P => ({ name, from: "x", send: async () => { throw new Error(msg); } });

test("primary SMTP failure falls back to Gmail and records state", async () => {
  const state = new Map();
  const r = await deliverVia([bad("smtp", "535 auth expired"), ok("gmail")], state, ["a@b.co"], "Deposit approved", "<p>x</p>");
  assert.equal(r.provider, "gmail");
  assert.match(state.get("smtp").lastError, /535/);
  assert.ok(state.get("gmail").lastSuccessAt);
});

test("primary success does not touch fallback", async () => {
  const state = new Map();
  let gmailCalls = 0;
  const g: P = { name: "gmail", from: "x", send: async () => { gmailCalls++; return { messageId: "g" }; } };
  const r = await deliverVia([ok("resend"), g], state, ["a@b.co"], "s", "h");
  assert.equal(r.provider, "resend");
  assert.equal(gmailCalls, 0);
});

test("all providers failing throws one combined error (callers decide; never a crash)", async () => {
  await assert.rejects(deliverVia([bad("smtp", "timeout"), bad("gmail", "bad app password")], new Map(), ["a@b.co"], "s", "h"), /smtp: timeout.*gmail: bad app password/);
  await assert.rejects(deliverVia([], new Map(), ["a@b.co"], "s", "h"), /not configured/);
});
