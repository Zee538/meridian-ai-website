import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { leadCollectionEnabled } from "../lib/lead-events.mjs";

const SUBMISSION_ID = /^[0-9A-Za-z_-]{8,128}$/;
const EVENT_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

// Netlify invokes the reserved submission-created function for verified Forms
// submissions and verifies the signed platform event before invocation.
export async function recordVerifiedContact(req, openStore, env) {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (!leadCollectionEnabled(env)) return new Response(null, { status: 204 });

  let submission;
  try {
    submission = (await req.json())?.payload;
  } catch {
    return new Response(null, { status: 400 });
  }
  if (submission?.form_name !== "contact") return new Response(null, { status: 204 });

  const { id, created_at: createdAt, data } = submission;
  if (typeof id !== "string" || !SUBMISSION_ID.test(id) ||
      typeof createdAt !== "string" || !EVENT_DATE.test(createdAt)) {
    return new Response(null, { status: 400 });
  }
  const date = new Date(createdAt);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== createdAt.slice(0, 10)) {
    return new Response(null, { status: 400 });
  }

  const day = date.toISOString().slice(0, 10);
  const fingerprint = createHash("sha256").update(id).digest("hex");
  const kind = data?.["demo-intent"] === "demo" ? "demo" : "contact";
  await openStore().set(`l/${day}/${kind}/${fingerprint}`, "1", { onlyIfNew: true });
  return new Response(null, { status: 204 });
}

export default (req) => recordVerifiedContact(req, () => getStore("analytics"), process.env);
