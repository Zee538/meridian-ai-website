import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { recordVerifiedContact } from "./functions/submission-created.mjs";
import { readAdminStats } from "./functions/stats.mjs";
import { aggregateLeadKeys, readLeadTotals } from "./lib/lead-events.mjs";

const env = { SITE_ID: "4cd289f0-c42d-4d3f-a4ab-62ca27e33ee2", MERIDIAN_LEAD_COLLECTION: "1" };
const submissions = new Map();
const store = {
  async set(key, value, options) {
    assert.deepEqual(options, { onlyIfNew: true });
    if (submissions.has(key)) return { modified: false };
    submissions.set(key, value);
    return { modified: true };
  },
  list({ prefix, paginate }) {
    const rows = Array.from(submissions.keys()).filter((key) => key.startsWith(prefix)).map((key) => ({ key }));
    if (!paginate) return Promise.resolve({ blobs: rows });
    return (async function* () {
      for (const row of rows) yield { blobs: [row] };
    })();
  },
};
const openStore = () => store;
const unavailable = () => assert.fail("An inactive or unauthorized request must not read or write Blob storage");
const day = new Date().toISOString().slice(0, 10);
const previous = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const base = "https://meridian.example";
function event(payload) {
  return new Request(`${base}/.netlify/functions/submission-created`, { method: "POST", body: JSON.stringify({ payload }) });
}
function form(id, date = day, intent = "") {
  return {
    id,
    form_name: "contact",
    created_at: `${date}T12:00:00Z`,
    data: { "demo-intent": intent, email: "fictional@example.test", name: "Example Person", message: "Fixture only" },
  };
}
async function submit(payload, runtimeEnv = env, storage = openStore) {
  return (await recordVerifiedContact(event(payload), storage, runtimeEnv)).status;
}

assert.equal(await submit(form("demo-fixture-1"), {}, unavailable), 204, "Do not ingest in previews or unconfigured releases");
assert.equal(await submit(form("demo-fixture-1"), { ...env, SITE_ID: "another-site" }, unavailable), 204);
assert.equal((await recordVerifiedContact(new Request(`${base}/contact/thanks/`), unavailable, env)).status, 405);
assert.equal(await submit({ ...form("demo-fixture-1"), form_name: "newsletter" }, env, unavailable), 204);
assert.equal(await submit({ data: form("demo-fixture-1").data }, env, unavailable), 204);
assert.equal(await submit({ ...form("bad-date"), created_at: "2026-02-31T10:00:00Z" }, env, unavailable), 400);

const demo = form("demo-fixture-1", day, "demo");
await Promise.all([submit(demo), submit(demo), submit(demo)]);
assert.equal(submissions.size, 1, "Retries of a verified submission count once");
assert.equal(await submit(form("contact-fixture-1", day, "appointment")), 204);
assert.equal(await submit(form("contact-fixture-2", previous, "demo")), 204);
assert.equal(await submit(form("contact-fixture-old", "2025-10-01")), 204);
const keys = [...submissions.keys()];
assert.equal(keys.length, 4);
assert.ok(keys.every((key) => /^l\/\d{4}-\d{2}-\d{2}\/(contact|demo)\/[a-f0-9]{64}$/.test(key)));
assert.ok([...submissions.values()].every((value) => value === "1"), "Only anonymous totals are persisted");

const booking = `l/${day}/booking/${createHash("sha256").update("fictional confirmed booking").digest("hex")}`;
assert.deepEqual(await readLeadTotals(store, [day, previous]), { contactForms: 3, demoRequests: 2, bookedCalls: null });
assert.deepEqual(aggregateLeadKeys([...keys, keys[0], booking], { dates: [day], bookedCallsConnected: true }),
  { contactForms: 2, demoRequests: 1, bookedCalls: 1 });
assert.deepEqual(aggregateLeadKeys([booking], { dates: [day] }), { contactForms: 0, demoRequests: 0, bookedCalls: null });

const statsRequest = new Request(`${base}/api/admin/stats?days=1`);
assert.equal((await readAdminStats(statsRequest, async () => null, unavailable, env)).status, 401);
const stats = await (await readAdminStats(statsRequest, async () => ({ id: "fictional-admin" }), openStore, env)).json();
assert.equal(stats.leadCollectionEnabled, true);
assert.deepEqual(stats.leads, { contactForms: 2, demoRequests: 1, bookedCalls: null });

console.log("Lead tracking checks passed: production opt-in, submission filtering, retry deduplication, private storage, date ranges and admin authorization.");
