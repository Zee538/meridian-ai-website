import { getStore } from "@netlify/blobs";
import { adminRevocationKey, json, sessionCookie } from "../lib/auth.mjs";

export async function logoutAdmin(req, secret, openAuthStore) {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ error: "bad_request" }, 415);
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return json({ error: "forbidden" }, 403);
  try {
    const key = await adminRevocationKey(req, secret);
    if (key) await openAuthStore().setJSON(key, { revoked: true });
  } catch {
    return json({ error: "logout_unavailable" }, 503);
  }
  return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
}

export default (req) => logoutAdmin(req, process.env.SESSION_SECRET, () => getStore({ name: "auth", consistency: "strong" }));

export const config = { path: "/api/admin/logout" };
