import assert from "node:assert/strict";
import { logoutAdmin } from "./functions/admin-logout.mjs";
import { readAdminStats } from "./functions/stats.mjs";
import { COOKIE_NAME, issueAdminSession, purgeAdminRevocations, sign } from "./lib/auth.mjs";

const secret = "analytics-in-memory-test-secret-only";
const origin = "https://meridian.example";
const now = Math.floor(Date.now() / 1000);
const first = await issueAdminSession(secret, now);
const second = await issueAdminSession(secret, now);
assert.notEqual(first, second, "Two sign-ins in the same second are distinct sessions");

function request(path, token, method = "GET", from = origin) {
  return new Request(`${origin}/api/admin/${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { cookie: `${COOKIE_NAME}=${token}` } : {}), origin: from },
  });
}

const entries = new Map();
const authStore = {
  get: async (key) => entries.get(key) || null,
  setJSON: async (key, value) => entries.set(key, value),
  delete: async (key) => entries.delete(key),
  list({ prefix, directories, paginate }) {
    const identifiers = [...entries.keys()].filter((key) => key.startsWith(prefix));
    if (directories) {
      return { directories: [...new Set(identifiers.map((key) => key.slice(0, key.lastIndexOf("/") + 1)))] };
    }
    assert.equal(paginate, true);
    return (async function* () { yield { blobs: identifiers.map((key) => ({ key })) }; })();
  },
};
let reads = 0;
const analyticsStore = { list: async () => { reads++; return { blobs: [] }; } };
const openStore = (name) => name === "auth" ? authStore : analyticsStore;
const stats = (token, open = openStore) => readAdminStats(request("stats?days=1", token), secret, open);
const logout = (token, open = () => authStore, from = origin) => logoutAdmin(request("logout", token, "POST", from), secret, open);

assert.equal((await stats(first)).status, 200);
assert.equal((await logout(first, undefined, "https://unrelated.example")).status, 403);
assert.equal(entries.size, 0);
const signedOut = await logout(first);
assert.equal(signedOut.status, 200);
assert.match(signedOut.headers.get("set-cookie"), /Max-Age=0/);
assert.equal((await stats(first)).status, 401);
assert.equal(reads, 1, "A signed-out session cannot read analytics records");
assert.equal((await stats(second)).status, 200, "Only the signed-out session is revoked");
assert.equal((await logout(first)).status, 200, "Sign-out can be retried");
assert.equal(entries.size, 1);
assert.ok([...entries.keys()].every((key) => !key.includes(first)));

const legacy = await sign(secret, { exp: now + 600 });
assert.equal((await stats(legacy)).status, 200, "Existing sessions work until sign-out or expiry");
assert.equal((await logout(legacy)).status, 200);
assert.equal((await stats(legacy)).status, 401);

const unavailable = () => { throw new Error("store unavailable"); };
const failedLogout = await logout(second, unavailable);
assert.equal(failedLogout.status, 503);
assert.equal(failedLogout.headers.get("set-cookie"), null, "The browser retains its session so sign-out can be retried");
assert.equal((await stats(second, unavailable)).status, 503, "Analytics fails closed if revocation cannot be checked");

let started, finish;
const reading = new Promise((resolve) => { started = resolve; });
const blockedRead = new Promise((resolve) => { finish = resolve; });
const waitingStats = stats(second, (name) => name === "auth" ? authStore : {
  async list() { started(); await blockedRead; return { blobs: [] }; },
});
await reading;
assert.equal((await logout(second)).status, 200);
finish();
assert.equal((await waitingStats).status, 401, "Sign-out also stops an analytics read already in progress");

const expiredKey = "admin-revocations/2026-12-30/expired";
const currentKey = "admin-revocations/2026-12-31/current";
const unrelated = "fails/another-purpose";
for (const key of [expiredKey, currentKey, unrelated]) await authStore.setJSON(key, {});
await purgeAdminRevocations(authStore, new Date("2026-12-31T12:00:00Z"));
assert.equal(entries.has(expiredKey), false);
assert.equal(entries.has(currentKey), true);
assert.equal(entries.has(unrelated), true);
console.log("Analytics sign-out checks passed: distinct sessions, durable revocation, legacy compatibility, outages, in-flight reads and cleanup.");
