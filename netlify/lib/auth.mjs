// Analytics event hashing and no-store JSON response helpers.

const ADMIN_REVOCATIONS = "admin-revocations/";

const enc = new TextEncoder();

async function hmacBytes(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

export async function hmacHex(secret, message) {
  const bytes = await hmacBytes(secret, message);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function purgeAdminRevocations(store, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const { directories } = await store.list({ directories: true, prefix: ADMIN_REVOCATIONS });
  for (const prefix of directories || []) {
    const day = /^(\d{4}-\d{2}-\d{2})\/$/.exec(prefix.slice(ADMIN_REVOCATIONS.length))?.[1];
    if (!prefix.startsWith(ADMIN_REVOCATIONS) || !day || day >= today) continue;
    for await (const page of store.list({ prefix, paginate: true })) {
      for (let start = 0; start < page.blobs.length; start += 25) {
        await Promise.all(page.blobs.slice(start, start + 25).map(({ key }) => store.delete(key)));
      }
    }
  }
}

export function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
  });
}
