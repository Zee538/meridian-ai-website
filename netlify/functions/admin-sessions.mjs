import { json } from "../lib/auth.mjs";
import { openAnalyticsAdmin } from "../lib/analytics-auth-runtime.mjs";

export default async (req) => {
  try {
    return await openAnalyticsAdmin().sessions(req);
  } catch {
    return json({ error: "sessions_unavailable" }, 503);
  }
};

export const config = {
  path: "/api/admin/sessions",
  rateLimit: { windowLimit: 25, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
