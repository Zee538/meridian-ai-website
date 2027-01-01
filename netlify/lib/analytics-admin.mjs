import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { authenticateDeckPassword, readDeckAccount } from "./deck-gateway.mjs";
import { json } from "./auth.mjs";

export const ADMIN_COOKIE = "__Host-meridian_analytics";
const SESSION_MS = 8 * 60 * 60 * 1000;
const CHALLENGE_MS = 3 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PASSKEYS = 5;
const INITIAL_GENERATION = "initial";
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

function credentialsRecord(data) {
  if (!data) return null;
  if (Array.isArray(data.passkeys)) return data;
  // Preserve the previously shipped single-passkey records and active sessions.
  return { passkeys: [data], generation: INITIAL_GENERATION };
}

function recoveryHash(accountId, input) {
  if (typeof input !== "string" || input.length > 100) return null;
  const value = input.replace(/[\s-]/g, "").toLowerCase();
  return /^[a-f0-9]{32}$/.test(value) ? hash(accountId + "|" + value) : null;
}

function sameRecoveryHash(expected, actual) {
  return typeof expected === "string" && typeof actual === "string" &&
    /^[a-f0-9]{64}$/.test(expected) && /^[a-f0-9]{64}$/.test(actual) &&
    timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(actual, "hex"));
}

function newRecoveryCode(accountId) {
  const value = randomBytes(16).toString("hex");
  return { display: value.match(/.{4}/g).join("-"), digest: recoveryHash(accountId, value) };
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

  async function readSession(req) {
    if (!configured || new URL(req.url).origin !== origin) return null;
    const key = browserSessionKey(req);
    if (!key) return null;
    const session = await authStore.get(key, { type: "json" });
    if (!session || session.expires <= Date.now() || !await activeAccount(session.email, session.id, session.version)) return null;
    const factors = credentialsRecord(await authStore.get(factorKey(session.id), { type: "json" }));
    if (!factors || factors.generation !== (session.generation ?? INITIAL_GENERATION) ||
        !factors.passkeys.some(({ id }) => id === session.credentialId)) return null;
    return { key, session, factors };
  }

  async function issueChallenge(state, passkeys, now = Date.now()) {
    const register = ["enroll", "add-backup", "recover"].includes(state.intent);
    const descriptors = passkeys.map(({ id, transports }) => ({ id, transports }));
    const options = register
      ? await generateRegistrationOptions({
        rpID, rpName: "Meridian Analytics", userName: state.email, userID: Buffer.from(state.accountId),
        excludeCredentials: descriptors, authenticatorSelection: { residentKey: "required", userVerification: "required" },
        attestationType: "none", timeout: CHALLENGE_MS,
      })
      : await generateAuthenticationOptions({
        rpID, allowCredentials: descriptors, userVerification: "required", timeout: CHALLENGE_MS,
      });
    const challengeId = token(now);
    const saved = await authStore.setJSON(recordKey("challenges", challengeId), {
      ...state, challenge: options.challenge, expires: now + CHALLENGE_MS,
    }, { onlyIfNew: true });
    return saved.modified ? json({ mode: register ? "register" : "authenticate", options, challengeId })
      : fail(503, "login_unavailable");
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
      const throttled = !await take(authStore, "login-ip|" + ip, now, 15) ||
        !await take(authStore, "login-email|" + email, now, 7);
      if (throttled) return fail(429, "rate_limited");

      const recovery = Object.hasOwn(data, "recoveryCode");
      const account = await authenticateDeckPassword(deckStore, email, password);
      if (!allowed(email) || !account || !accountIdFormat.test(account.id) || !account.version) {
        return fail(401, recovery ? "recovery_invalid" : "invalid");
      }
      const factors = credentialsRecord(await authStore.get(factorKey(account.id), { type: "json" }));
      const intent = recovery ? "recover" : factors ? "login" : "enroll";
      const state = { intent, email, accountId: account.id, version: account.version, generation: factors?.generation ?? INITIAL_GENERATION };
      if (recovery) {
        state.recoveryDigest = recoveryHash(account.id, data.recoveryCode);
        if (!sameRecoveryHash(factors?.recoveryDigest, state.recoveryDigest)) return fail(401, "recovery_invalid");
      }
      return await issueChallenge(state, factors?.passkeys ?? [], now);
    } catch {
      return fail(503, "login_unavailable");
    }
  }

  async function security(req) {
    try {
      const data = await readAction(req, origin);
      if (data instanceof Response) return data;
      const current = await readSession(req);
      if (!current) return fail(401, "unauthorized");
      const { key, session, factors } = current;
      if (data.action === "status") {
        return json({ passkeyCount: factors.passkeys.length, maxPasskeys: MAX_PASSKEYS, hasRecoveryCode: !!factors.recoveryDigest });
      }
      if (!["add-passkey", "rotate-recovery"].includes(data.action)) return fail(400, "bad_request");
      if (data.action === "add-passkey" && factors.passkeys.length >= MAX_PASSKEYS) return fail(409, "passkey_limit");
      const now = Date.now();
      if (!await take(authStore, "security|" + session.id, now, 12)) return fail(429, "rate_limited");
      return await issueChallenge({
        intent: data.action === "add-passkey" ? "approve-backup" : "rotate-recovery",
        email: session.email, accountId: session.id, version: session.version,
        generation: factors.generation, sessionKey: key,
      }, factors.passkeys, now);
    } catch {
      return fail(503, "login_unavailable");
    }
  }

  async function registration(state, response) {
    try {
      const result = await verifyRegistrationResponse({
        response, expectedChallenge: state.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      });
      if (!result.verified || !result.registrationInfo) return null;
      const { id, publicKey, counter, transports } = result.registrationInfo.credential;
      return { id, publicKey: Buffer.from(publicKey).toString("base64url"), counter, transports };
    } catch { return null; }
  }

  async function assertion(state, response, factor) {
    try {
      const result = await verifyAuthenticationResponse({
        response, expectedChallenge: state.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
        credential: { ...factor, publicKey: new Uint8Array(Buffer.from(factor.publicKey, "base64url")) },
      });
      return result.verified ? { ...factor, counter: result.authenticationInfo.newCounter } : null;
    } catch { return null; }
  }

  async function saveSession(state, credentialId, generation, now) {
    const sid = token(now);
    const key = recordKey("sessions", sid);
    const saved = await authStore.setJSON(key, {
      email: state.email, id: state.accountId, version: state.version, credentialId, generation, expires: now + SESSION_MS,
    }, { onlyIfNew: true });
    return saved.modified ? { sid, key } : null;
  }

  function sessionResponse(session, extra = {}) {
    return json({ ok: true, ...extra }, 200, { "set-cookie": adminCookie(session.sid, SESSION_MS / 1000) });
  }

  async function finishRegistration(state, response, current, stored, now) {
    const { intent, accountId } = state;
    if (intent === "enroll" && current) return fail(409, "conflict");
    if (intent === "add-backup" && current.passkeys.length >= MAX_PASSKEYS) return fail(409, "passkey_limit");
    if (intent === "recover" && !sameRecoveryHash(current.recoveryDigest, state.recoveryDigest)) {
      return fail(401, "recovery_invalid");
    }

    const credential = await registration(state, response);
    if (!credential || current?.passkeys.some(({ id }) => id === credential.id)) return fail(401, "verification_failed");
    const recovery = intent === "recover" ? newRecoveryCode(accountId) : null;
    const next = intent === "add-backup"
      ? { ...current, passkeys: [...current.passkeys, credential] }
      : { generation: recovery ? randomBytes(16).toString("hex") : INITIAL_GENERATION,
        passkeys: [credential], ...(recovery && { recoveryDigest: recovery.digest }) };

    const session = intent === "add-backup" ? null : await saveSession(state, credential.id, next.generation, now);
    if (intent !== "add-backup" && !session) return fail(503, "login_unavailable");
    // The pending session stays unusable until this credential and generation commit.
    let committed = false;
    try {
      const saved = await authStore.setJSON(factorKey(accountId), next, stored ? { onlyIfMatch: stored.etag } : { onlyIfNew: true });
      committed = saved.modified;
    } finally {
      if (!committed && session) await authStore.delete(session.key);
    }
    if (!committed) return fail(409, "conflict");
    if (!session) return json({ ok: true });
    return sessionResponse(session, recovery ? { recoveryCode: recovery.display } : undefined);
  }

  async function finishAssertion(state, response, current, stored, now) {
    const factor = current.passkeys.find(({ id }) => id === response.id);
    if (!factor) return fail(401, "verification_failed");
    const updated = await assertion(state, response, factor);
    if (!updated) return fail(401, "verification_failed");
    const recovery = state.intent === "rotate-recovery" ? newRecoveryCode(state.accountId) : null;
    const passkeys = current.passkeys.map((entry) => entry.id === updated.id ? updated : entry);
    const saved = await authStore.setJSON(factorKey(state.accountId), {
      ...current, passkeys, ...(recovery && { recoveryDigest: recovery.digest }),
    }, { onlyIfMatch: stored.etag });
    if (!saved.modified) return fail(409, "conflict");
    if (recovery) return json({ ok: true, recoveryCode: recovery.display });
    if (state.intent === "approve-backup") {
      return issueChallenge({ intent: "add-backup", email: state.email, accountId: state.accountId, version: state.version,
        generation: current.generation, sessionKey: state.sessionKey }, passkeys, now);
    }
    const session = await saveSession(state, factor.id, current.generation, now);
    return session ? sessionResponse(session) : fail(503, "login_unavailable");
  }

  async function complete(req, ip = "unknown") {
    try {
      const data = await readAction(req, origin);
      if (data instanceof Response) return data;
      const key = recordKey("challenges", data.challengeId);
      if (!key || !data.credential || typeof data.credential.id !== "string") return fail(400, "bad_request");
      const now = Date.now();
      if (!await take(authStore, "complete-ip|" + ip, now, 20)) return fail(429, "rate_limited");
      const challenge = await authStore.getWithMetadata(key, { type: "json" });
      const state = challenge?.data;
      if (!state?.challenge || state.expires <= now) return fail(401, "challenge_expired");

      const intent = state.intent ?? (state.mode === "register" ? "enroll" : state.mode === "authenticate" ? "login" : null);
      if (!["enroll", "login", "recover", "approve-backup", "add-backup", "rotate-recovery"].includes(intent)) {
        return fail(401, "challenge_expired");
      }
      const management = ["approve-backup", "add-backup", "rotate-recovery"].includes(intent);
      if (management) {
        const current = await readSession(req);
        if (!current || current.key !== state.sessionKey || current.session.id !== state.accountId ||
            current.session.version !== state.version || current.factors.generation !== state.generation) return fail(401, "unauthorized");
      }

      const claimed = await authStore.setJSON(key, { used: true }, { onlyIfMatch: challenge.etag });
      if (!claimed.modified || !await activeAccount(state.email, state.accountId, state.version)) return fail(401, "challenge_expired");
      const stored = await authStore.getWithMetadata(factorKey(state.accountId), { type: "json" });
      const current = credentialsRecord(stored?.data);
      if ((intent !== "enroll" && !current) ||
          (current?.generation ?? INITIAL_GENERATION) !== (state.generation ?? INITIAL_GENERATION)) return fail(401, "challenge_expired");

      const action = { ...state, intent };
      return await (["enroll", "add-backup", "recover"].includes(intent)
        ? finishRegistration(action, data.credential, current, stored, now)
        : finishAssertion(action, data.credential, current, stored, now));
    } catch {
      return fail(503, "login_unavailable");
    }
  }

  async function authorize(req) {
    const current = await readSession(req);
    return current ? { id: current.session.id, email: current.session.email } : null;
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

  return { login, security, complete, authorize, logout };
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
