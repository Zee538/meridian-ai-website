import { getStore } from "@netlify/blobs";
import { createAnalyticsAdmin } from "./analytics-admin.mjs";

function openStore(name) {
  return getStore({ name, consistency: "strong" });
}

export function openAnalyticsAdmin() {
  return createAnalyticsAdmin({
    authStore: openStore("meridian-analytics-admin"),
    deckStore: openStore("meridian-deck-logins"),
    origin: "https://meridian-aisolutions.com",
    allowedEmailHashes: [
      "6cf2d3f16c4982c8e0c995aee0862ed48610065ac42c03c2094271c0bc74576b",
      "1321feec26d87a63809e2ee721295b08d6d13d1f440ab33270adfd41c34f3fd1",
    ],
  });
}
