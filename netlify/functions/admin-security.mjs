import { json } from "../lib/auth.mjs";
import { openAnalyticsAdmin } from "../lib/analytics-auth-runtime.mjs";

export default async (req) => {
  try {
    return await openAnalyticsAdmin().security(req);
  } catch {
    return json({ error: "login_unavailable" }, 503);
  }
};

export const config = {
  path: "/api/admin/security",
  rateLimit: { windowLimit: 15, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
