import { getStore } from "@netlify/blobs";
import { adminRevocationKey, json } from "../lib/auth.mjs";
import { aggregate, dayOf } from "../lib/events.mjs";

export async function readAdminStats(req, secret, openStore) {
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  try {
    const key = await adminRevocationKey(req, secret);
    if (!key) return json({ error: "unauthorized" }, 401);
    const sessions = openStore("auth");
    if (await sessions.get(key, { type: "json" })) return json({ error: "unauthorized" }, 401);

    const asked = parseInt(new URL(req.url).searchParams.get("days") || "7", 10);
    const days = Math.min(90, Math.max(1, Number.isFinite(asked) ? asked : 7));

    const dates = [];
    for (let i = days - 1; i >= 0; i--) dates.push(dayOf(new Date(Date.now() - i * 86400000)));

    const store = openStore("analytics");
    const keysByDate = {};
    await Promise.all(
      dates.map(async (date) => {
        const { blobs } = await store.list({ prefix: `e/${date}/` });
        keysByDate[date] = blobs.map((b) => b.key);
      })
    );

    if (await sessions.get(key, { type: "json" })) return json({ error: "unauthorized" }, 401);
    return json({ ...aggregate(dates, keysByDate), generatedAt: new Date().toISOString() });
  } catch {
    return json({ error: "stats_unavailable" }, 503);
  }
}

export default (req) => readAdminStats(req, process.env.SESSION_SECRET, (name) => getStore({ name, consistency: "strong" }));

export const config = { path: "/api/admin/stats" };
