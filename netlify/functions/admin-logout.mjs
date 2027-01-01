import { json } from "../lib/auth.mjs";
import { openAnalyticsAdmin } from "../lib/analytics-auth-runtime.mjs";

export default async (req) => {
  try {
    return await openAnalyticsAdmin().logout(req);
  } catch {
    return json({ error: "logout_unavailable" }, 503);
  }
};

export const config = { path: "/api/admin/logout" };
