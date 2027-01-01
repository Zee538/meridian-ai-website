import { getStore } from "@netlify/blobs";
import { json } from "../lib/auth.mjs";
import { openAnalyticsAdmin } from "../lib/analytics-auth-runtime.mjs";
import { aggregate, dayOf } from "../lib/events.mjs";
import { aggregateLeadKeys, leadCollectionEnabled, readLeadTotals } from "../lib/lead-events.mjs";

export async function readAdminStats(req, authorize, openStore, env = {}) {
  if (req.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  try {
    if (!await authorize(req)) return json({ error: "unauthorized" }, 401);

    const asked = parseInt(new URL(req.url).searchParams.get("days") || "7", 10);
    const days = Math.min(90, Math.max(1, Number.isFinite(asked) ? asked : 7));

    const dates = [];
    for (let i = days - 1; i >= 0; i--) dates.push(dayOf(new Date(Date.now() - i * 86400000)));

    const store = openStore("analytics");
    const keysByDate = {};
    const trackingLeads = leadCollectionEnabled(env);
    const [leads] = await Promise.all([
      trackingLeads ? readLeadTotals(store, dates) : aggregateLeadKeys([]),
      ...dates.map(async (date) => {
        const { blobs } = await store.list({ prefix: `e/${date}/` });
        keysByDate[date] = blobs.map((b) => b.key);
      }),
    ]);

    if (!await authorize(req)) return json({ error: "unauthorized" }, 401);
    return json({ ...aggregate(dates, keysByDate), leads, leadCollectionEnabled: trackingLeads, generatedAt: new Date().toISOString() });
  } catch {
    return json({ error: "stats_unavailable" }, 503);
  }
}

export default (req) => readAdminStats(req, (request) => openAnalyticsAdmin().authorize(request),
  (name) => getStore({ name, consistency: "strong" }), process.env);

export const config = { path: "/api/admin/stats" };
