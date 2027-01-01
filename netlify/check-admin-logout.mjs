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
const revision = (data) => digest(JSON.stringify(data));
const authStore = {
  get: async (key) => entries.get(key) || null,
  getWithMetadata: async (key) => {
    const data = entries.get(key);
    return data ? { data, etag: revision(data) } : null;
  },
  setJSON: async (key, data, options = {}) => {
    const existing = entries.get(key);
    if ((options.onlyIfNew && existing) ||
        (options.onlyIfMatch && (!existing || revision(existing) !== options.onlyIfMatch))) return { modified: false };
    entries.set(key, data);
    return { modified: true };
  },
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

function request(path, cookie, method = "GET", from = origin, body = {}) {
  return new Request(origin + "/api/admin/" + path, {
    method,
    body: method === "POST" ? JSON.stringify(body) : undefined,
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

const unavailable = { getWithMetadata() { throw new Error("store unavailable"); } };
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
for (const key of ["challenges/2026-12-28/test", "traffic/2026-12-30/test", "sessions/2026-12-29/test", "sessions/2026-11-30/test"]) entries.set(key, {});
await purgeAnalyticsAdmin(authStore, Date.parse("2026-12-31T12:00:00Z"));
assert.equal(entries.has("challenges/2026-12-28/test"), false);
assert.equal(entries.has("traffic/2026-12-30/test"), true, "An eight-hour session can remain valid across midnight");
assert.equal(entries.has("sessions/2026-12-29/test"), true, "Recent signed-out sessions stay in sign-in history");
assert.equal(entries.has("sessions/2026-11-30/test"), false, "Sign-in history ages out");
assert.equal(entries.has("credentials/" + first.id), true, "Cleanup preserves passkeys");
const migrationCookie = makeSession(first, "c".repeat(64));
const previousCredential = entries.get("credentials/" + first.id);
entries.set("credentials/" + first.id, { generation: "initial", passkeys: [previousCredential, { id: "backup" }] });
assert.equal((await stats(migrationCookie)).status, 200, "Adding a backup preserves an existing cookie and passkey");
entries.set("credentials/" + first.id, { generation: "recovered", passkeys: [{ id: "replacement" }] });
assert.equal((await stats(migrationCookie)).status, 401, "Recovery generation invalidates an active legacy session");

const currentFirst = makeSession({ ...first, version: "after-recovery" }, "d".repeat(64));
const otherFirst = makeSession({ ...first, version: "after-recovery" }, "e".repeat(64));
const currentSecond = makeSession({ ...second, version: "new-session" }, "1".repeat(64));
const sessionAction = (cookie, body, from) => admin.sessions(request("sessions", cookie, "POST", from, body));
const complete = (cookie, body) => admin.complete(request("mfa", cookie, "POST", origin, body));
assert.equal((await sessionAction(null, { action: "list" })).status, 401);
assert.equal((await sessionAction(currentFirst, { action: "list" }, "https://unrelated.example")).status, 403);

const firstView = await (await sessionAction(currentFirst, { action: "list" })).json();
assert.equal(firstView.historyDays, 30);
assert.equal(firstView.active.length, 3);
assert.equal(firstView.active.filter(({ current }) => current).length, 1);
const other = firstView.active.find(({ email, current }) => email === first.email && !current);
const secondSession = firstView.active.find(({ email }) => email === second.email);
assert.deepEqual(Object.keys(secondSession).sort(), ["current", "device", "email", "expiresAt", "id", "issuedAt", "method"]);
assert.ok(!JSON.stringify(firstView).includes(currentSecond.split("=")[1]), "Session listings do not expose bearer tokens");
assert.equal((await sessionAction(currentFirst, { action: "revoke", id: firstView.active.find(({ current }) => current).id })).status, 404);
assert.equal((await sessionAction(currentFirst, { action: "revoke", id: other.id })).status, 200);
assert.equal((await stats(otherFirst)).status, 401);
assert.equal((await stats(currentFirst)).status, 200);
assert.equal((await stats(currentSecond)).status, 200);
const retained = await (await sessionAction(currentSecond, { action: "list" })).json();
assert.ok(retained.history.some(({ id }) => id === other.id), "Revocation keeps the sign-in activity");
assert.ok(retained.active.every(({ id }) => id !== other.id));

const crossStart = await sessionAction(currentFirst, { action: "revoke", id: secondSession.id });
assert.equal(crossStart.status, 200);
const stepUp = await crossStart.json();
assert.equal(stepUp.mode, "authenticate", "Ending the other admin's session requires a new passkey verification");
assert.equal((await complete(currentSecond, { challengeId: stepUp.challengeId, credential: { id: "unused-credential" } })).status, 401);
assert.equal((await stats(currentSecond)).status, 200, "Starting, or using the wrong session for, step-up does not revoke the target");

const oldDate = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
for (let i = 0; i < 110; i++) {
  const issuedAt = Date.now() - 5 * 86400000 - i;
  entries.set("sessions/" + oldDate + "/" + digest("history:" + i), {
    ...first, issuedAt, expires: issuedAt + 8 * 3600000, method: "passkey", device: "Chrome · Android",
  });
}
const bounded = await (await sessionAction(currentFirst, { action: "list" })).json();
assert.equal(bounded.history.length, 100);
assert.equal(bounded.active.length, 2, "The history cap does not hide any active sessions");
assert.ok(bounded.history.some(({ method, device }) => method === "passkey" && device === "Chrome · Android"));
console.log("Analytics session checks passed: sign-out, history, legacy compatibility, cross-account verification, recovery revocation, in-flight reads and cleanup.");
