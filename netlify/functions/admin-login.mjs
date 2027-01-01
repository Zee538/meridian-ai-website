import { json } from "../lib/auth.mjs";
import { openAnalyticsAdmin } from "../lib/analytics-auth-runtime.mjs";

export default async (req, context) => {
  try {
    const admin = openAnalyticsAdmin();
    const action = new URL(req.url).pathname === "/api/admin/mfa" ? admin.complete : admin.login;
    return await action(req, context.ip);
  } catch {
    return json({ error: "login_unavailable" }, 503);
  }
};

export const config = {
  path: ["/api/admin/login", "/api/admin/mfa"],
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
