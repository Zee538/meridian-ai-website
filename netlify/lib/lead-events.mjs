const MERIDIAN_SITE_ID = "4cd289f0-c42d-4d3f-a4ab-62ca27e33ee2";
const LEAD_KEY = /^l\/(\d{4}-\d{2}-\d{2})\/(contact|demo|booking)\/([0-9a-f]{64})$/;

export function leadCollectionEnabled(env) {
  // Set this flag in Netlify's Functions scope for Production only. It is off
  // when absent, including in local development and Deploy Previews.
  return env.SITE_ID === MERIDIAN_SITE_ID && env.MERIDIAN_LEAD_COLLECTION === "1";
}

export function aggregateLeadKeys(keys, { dates, bookedCallsConnected = false } = {}) {
  const totals = { contactForms: 0, demoRequests: 0, bookedCalls: bookedCallsConnected ? 0 : null };
  const selected = dates ? new Set(dates) : null;
  for (const key of new Set(keys)) {
    if (typeof key !== "string") continue;
    const match = LEAD_KEY.exec(key);
    if (!match || (selected && !selected.has(match[1]))) continue;
    const kind = match[2];
    if (kind === "booking") {
      if (bookedCallsConnected) totals.bookedCalls++;
    } else {
      totals.contactForms++;
      if (kind === "demo") totals.demoRequests++;
    }
  }
  return totals;
}

export async function readLeadTotals(store, dates) {
  const months = new Set(dates.map((date) => date.slice(0, 7)));
  const keys = [];
  for (const month of months) {
    for await (const { blobs } of store.list({ prefix: `l/${month}-`, paginate: true })) {
      for (const { key } of blobs) keys.push(key);
    }
  }
  return aggregateLeadKeys(keys, { dates });
}
