import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readAdminStats } from "./functions/stats.mjs";
import { ADMIN_COOKIE, createAnalyticsAdmin, purgeAnalyticsAdmin } from "./lib/analytics-admin.mjs";

const origin = "https://meridian.example";
const first = { id: "11111111-1111-4111-8111-111111111111", email: "first@example.test", version: "A" };
const second = { id: "22222222-2222-4222-8222-222222222222", email: "second@example.test", version: "B" };
const entries = new Map();
const accounts = new Map();
const currentDay = new Date().toISOString().slice(0, 10);
const expires = Date.now() + 60000;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const authStore = {
  get: async (key) => entries.get(key) || null,
  delete: async (key) => entries.delete(key),
  list({ prefix, directories, paginate }) {
    const keys = [...entries.keys()].filter((key) => key.startsWith(prefix));
    if (directories) return { directories: [...new Set(keys.map((key) => key.slice(0, key.lastIndexOf("/") + 1)))] };
    assert.equal(paginate, true);
    return (async function* () { yield { blobs: keys.map((key) => ({ key })) }; })();
  },
};

function makeSession(owner, token) {
  const credentialId = "test-" + owner.id;
  accounts.set("accounts/" + digest(owner.email), owner);
  entries.set("credentials/" + owner.id, { id: credentialId });
  entries.set("sessions/" + currentDay + "/" + digest(token), { ...owner, credentialId, expires });
  return ADMIN_COOKIE + "=" + currentDay + "." + token;
}
const firstCookie = makeSession(first, "f".repeat(64));
const secondCookie = makeSession(second, "a".repeat(64));
const deckStore = { get: async (key) => accounts.get(key) || null };
const admin = createAnalyticsAdmin({ authStore, deckStore, allowedEmailHashes: [digest(first.email), digest(second.email)], origin });

function request(path, cookie, method = "GET", from = origin) {
  return new Request(origin + "/api/admin/" + path, {
    method,
    body: method === "POST" ? "{}" : undefined,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), origin: from },
  });
}

let reads = 0;
const analyticsStore = { list: async () => { reads++; return { blobs: [] }; } };
const stats = (cookie, authorize = admin.authorize, open = () => analyticsStore) => readAdminStats(request("stats?days=1", cookie), authorize, open);
const logout = (cookie, from) => admin.logout(request("logout", cookie, "POST", from));

assert.equal((await stats(firstCookie)).status, 200);
assert.equal((await logout(firstCookie, "https://unrelated.example")).status, 403);
const signedOut = await logout(firstCookie);
assert.equal(signedOut.status, 200);
assert.match(signedOut.headers.get("set-cookie"), /Max-Age=0/);
assert.equal((await stats(firstCookie)).status, 401);
assert.equal(reads, 1, "A signed-out session cannot read analytics records");
assert.equal((await stats(secondCookie)).status, 200, "Sign-out is scoped to the current session");
assert.equal((await logout(firstCookie)).status, 200, "Sign-out can be retried");
assert.equal((await stats("mh_admin=legacy_session_fixture")).status, 401, "Legacy shared-password sessions are retired");

const unavailable = { delete() { throw new Error("store unavailable"); } };
const disconnected = createAnalyticsAdmin({ authStore: unavailable, deckStore, allowedEmailHashes: [digest(first.email), digest(second.email)], origin });
const failedLogout = await disconnected.logout(request("logout", secondCookie, "POST"));
assert.equal(failedLogout.status, 503);
assert.equal(failedLogout.headers.get("set-cookie"), null, "The browser can retry sign-out");
assert.equal((await stats(secondCookie, disconnected.authorize)).status, 503, "Stats fail closed if authorization is unavailable");

let started, finish;
const reading = new Promise((resolve) => { started = resolve; });
const blockedRead = new Promise((resolve) => { finish = resolve; });
const waitingStats = stats(secondCookie, admin.authorize, () => ({
  async list() { started(); await blockedRead; return { blobs: [] }; },
}));
await reading;
assert.equal((await logout(secondCookie)).status, 200);
finish();
assert.equal((await waitingStats).status, 401, "Sign-out also stops a read already in progress");

const renewedCookie = makeSession(first, "b".repeat(64));
accounts.set("accounts/" + digest(first.email), { ...first, version: "reset" });
assert.equal((await stats(renewedCookie)).status, 401, "Changing an account password ends its analytics sessions");
for (const key of ["challenges/2026-12-28/test", "traffic/2026-12-30/test", "sessions/2026-12-29/test"]) entries.set(key, {});
await purgeAnalyticsAdmin(authStore, Date.parse("2026-12-31T12:00:00Z"));
assert.equal(entries.has("challenges/2026-12-28/test"), false);
assert.equal(entries.has("traffic/2026-12-30/test"), true, "An eight-hour session can remain valid across midnight");
assert.equal(entries.has("sessions/2026-12-29/test"), false);
assert.equal(entries.has("credentials/" + first.id), true, "Cleanup preserves passkeys");
const migrationCookie = makeSession(first, "c".repeat(64));
const previousCredential = entries.get("credentials/" + first.id);
entries.set("credentials/" + first.id, { generation: "initial", passkeys: [previousCredential, { id: "backup" }] });
assert.equal((await stats(migrationCookie)).status, 200, "Adding a backup preserves an existing cookie and passkey");
entries.set("credentials/" + first.id, { generation: "recovered", passkeys: [{ id: "replacement" }] });
assert.equal((await stats(migrationCookie)).status, 401, "Recovery generation invalidates an active legacy session");
console.log("Analytics sign-out checks passed for separate sessions, legacy compatibility, recovery revocation, outages, in-flight reads and cleanup.");
