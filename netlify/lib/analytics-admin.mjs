import { createHash, randomBytes } from "node:crypto";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { authenticateDeckPassword, readDeckAccount } from "./deck-gateway.mjs";
import { json } from "./auth.mjs";

export const ADMIN_COOKIE = "__Host-meridian_analytics";
const SESSION_MS = 8 * 60 * 60 * 1000;
const CHALLENGE_MS = 3 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const emailFormat = /^[a-z0-9._+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,40}$/;
const accountIdFormat = /^[a-f0-9-]{36}$/;

const hash = (value) => createHash("sha256").update(value).digest("hex");
const day = (now) => new Date(now).toISOString().slice(0, 10);
const token = (now) => day(now) + "." + randomBytes(32).toString("hex");
function recordKey(prefix, value) {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4}-\d{2}-\d{2})\.([a-f0-9]{64})$/.exec(value);
  return parts ? prefix + "/" + parts[1] + "/" + hash(parts[2]) : null;
}

function adminCookie(value, maxAge) {
  return ADMIN_COOKIE + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge;
}

function browserSessionKey(req) {
  const cookies = (req.headers.get("cookie") || "").split(";").map((part) => part.trim())
    .filter((part) => part.startsWith(ADMIN_COOKIE + "="));
  return cookies.length === 1 && recordKey("sessions", cookies[0].slice(ADMIN_COOKIE.length + 1)) || null;
}

const fail = (status, error) => json({ error }, status);

async function readAction(req, origin) {
  if (req.method !== "POST") return fail(405, "method_not_allowed");
  if (req.headers.get("origin") !== origin || new URL(req.url).origin !== origin) return fail(403, "forbidden");
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return fail(415, "bad_request");
  if (Number(req.headers.get("content-length")) > 16000) return fail(413, "bad_request");
  const body = await req.text();
  if (body.length > 16000) return fail(413, "bad_request");
  try {
    const data = JSON.parse(body);
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  return fail(400, "bad_request");
}

async function take(store, label, now, limit) {
  const start = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const key = "traffic/" + day(start) + "/" + hash(label + "|" + start);
  for (let attempt = 0; attempt < 4; attempt++) {
    const existing = await store.getWithMetadata(key, { type: "json" });
    const count = existing?.data?.count ?? 0;
    if (count >= limit) return false;
    const change = await store.setJSON(key, { count: count + 1 }, existing ? { onlyIfMatch: existing.etag } : { onlyIfNew: true });
    if (change.modified) return true;
  }
  return false;
}

export function createAnalyticsAdmin({ authStore, deckStore, origin, allowedEmailHashes }) {
  const rpID = new URL(origin).hostname;
  const admins = new Set(allowedEmailHashes);
  const configured = admins.size === 2 && [...admins].every((fingerprint) => /^[a-f0-9]{64}$/.test(fingerprint));
  const allowed = (email) => admins.has(hash(email));

  const factorKey = (id) => "credentials/" + id;

  async function activeAccount(email, id, version) {
    if (!configured || !allowed(email)) return false;
    const current = await readDeckAccount(deckStore, email);
    return !!current && current.id === id && current.version === version;
  }

  async function login(req, ip = "unknown") {
    try {
      const data = await readAction(req, origin);
      if (data instanceof Response) return data;
      if (!configured) return fail(503, "not_configured");
      const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
      const password = data.password;
      if (!emailFormat.test(email) || email.length > 190 || typeof password !== "string" || !password || password.length > 128) {
        return fail(400, "bad_credentials");
      }
      const now = Date.now();
      if (!await take(authStore, "login-ip|" + ip, now, 15) ||
          !await take(authStore, "login-email|" + email, now, 7)) return fail(429, "rate_limited");

      const account = await authenticateDeckPassword(deckStore, email, password);
      if (!allowed(email) || !account || !accountIdFormat.test(account.id) || !account.version) return fail(401, "invalid");
      const factor = await authStore.get(factorKey(account.id), { type: "json" });
      const mode = factor ? "authenticate" : "register";
      const options = factor
        ? await generateAuthenticationOptions({ rpID, allowCredentials: [{ id: factor.id, transports: factor.transports }], userVerification: "required", timeout: CHALLENGE_MS })
        : await generateRegistrationOptions({
          rpID, rpName: "Meridian Analytics", userName: email, userID: Buffer.from(account.id),
          authenticatorSelection: { residentKey: "required", userVerification: "required" }, attestationType: "none", timeout: CHALLENGE_MS,
        });

      const challengeId = token(now);
      const saved = await authStore.setJSON(recordKey("challenges", challengeId), {
        challenge: options.challenge, mode, email, accountId: account.id, version: account.version, expires: now + CHALLENGE_MS,
      }, { onlyIfNew: true });
      return saved.modified ? json({ mode, options, challengeId }) : fail(503, "login_unavailable");
    } catch {
      return fail(503, "login_unavailable");
    }
  }

  async function verifyFactor(state, response) {
    const key = factorKey(state.accountId);
    const existing = await authStore.getWithMetadata(key, { type: "json" });
    if (state.mode === "register") {
      if (existing) return false;
      let result;
      try {
        result = await verifyRegistrationResponse({
          response, expectedChallenge: state.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
        });
      } catch { return false; }
      if (!result.verified || !result.registrationInfo) return false;
      const { id, publicKey, counter, transports } = result.registrationInfo.credential;
      const saved = await authStore.setJSON(key, {
        id, publicKey: Buffer.from(publicKey).toString("base64url"), counter, transports,
      }, { onlyIfNew: true });
      return saved.modified ? id : false;
    }
    if (state.mode !== "authenticate" || !existing || existing.data.id !== response.id) return false;
    const factor = existing.data;
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response, expectedChallenge: state.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
        credential: { ...factor, publicKey: new Uint8Array(Buffer.from(factor.publicKey, "base64url")) },
      });
    } catch { return false; }
    if (!result.verified) return false;
    const saved = await authStore.setJSON(key, {
      ...factor, counter: result.authenticationInfo.newCounter,
    }, { onlyIfMatch: existing.etag });
    return saved.modified ? factor.id : false;
  }

  async function complete(req, ip = "unknown") {
    try {
      const data = await readAction(req, origin);
      if (data instanceof Response) return data;
      const key = recordKey("challenges", data.challengeId);
      if (!key || !data.credential || typeof data.credential.id !== "string") return fail(400, "bad_request");
      const now = Date.now();
      if (!await take(authStore, "complete-ip|" + ip, now, 20)) return fail(429, "rate_limited");
      const stored = await authStore.getWithMetadata(key, { type: "json" });
      const state = stored?.data;
      if (!state?.challenge || state.expires <= now) return fail(401, "challenge_expired");
      const claimed = await authStore.setJSON(key, { used: true }, { onlyIfMatch: stored.etag });
      if (!claimed.modified || !await activeAccount(state.email, state.accountId, state.version)) return fail(401, "challenge_expired");

      const credentialId = await verifyFactor(state, data.credential);
      if (!credentialId) return fail(401, "verification_failed");
      const sid = token(now);
      const saved = await authStore.setJSON(recordKey("sessions", sid), {
        email: state.email, id: state.accountId, version: state.version, credentialId, expires: now + SESSION_MS,
      }, { onlyIfNew: true });
      if (!saved.modified) return fail(503, "login_unavailable");
      return json({ ok: true }, 200, { "set-cookie": adminCookie(sid, SESSION_MS / 1000) });
    } catch {
      return fail(503, "login_unavailable");
    }
  }

  async function authorize(req) {
    if (!configured || new URL(req.url).origin !== origin) return null;
    const key = browserSessionKey(req);
    if (!key) return null;
    const session = await authStore.get(key, { type: "json" });
    if (!session || session.expires <= Date.now() || !await activeAccount(session.email, session.id, session.version)) return null;
    const factor = await authStore.get(factorKey(session.id), { type: "json" });
    return factor && factor.id === session.credentialId ? { id: session.id, email: session.email } : null;
  }

  async function logout(req) {
    try {
      const action = await readAction(req, origin);
      if (action instanceof Response) return action;
      const key = browserSessionKey(req);
      if (key) await authStore.delete(key);
      return json({ ok: true }, 200, { "set-cookie": adminCookie("", 0) });
    } catch {
      return fail(503, "logout_unavailable");
    }
  }

  return { login, complete, authorize, logout };
}

export async function purgeAnalyticsAdmin(store, now = Date.now()) {
  const cutoff = day(now - DAY_MS);
  for (const prefix of ["sessions/", "challenges/", "traffic/"]) {
    const { directories } = await store.list({ directories: true, prefix });
    for (const dir of directories) {
      if (!dir.startsWith(prefix) || !/^\d{4}-\d{2}-\d{2}\/$/.test(dir.slice(prefix.length)) || dir.slice(prefix.length, -1) >= cutoff) continue;
      for await (const page of store.list({ prefix: dir, paginate: true })) {
        for (let start = 0; start < page.blobs.length; start += 25) {
          await Promise.all(page.blobs.slice(start, start + 25).map(({ key }) => store.delete(key)));
        }
      }
    }
  }
}
