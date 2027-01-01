export const SESSION_HISTORY_DAYS = 30;
export const SESSION_MS = 8 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const HISTORY_LIMIT = 100;
const SESSION_KEY = /^sessions\/(\d{4}-\d{2}-\d{2})\/([a-f0-9]{64})$/;
const SESSION_ID = /^(\d{4}-\d{2}-\d{2})\.([a-f0-9]{64})$/;
const SESSION_DIRECTORY = /^sessions\/(\d{4}-\d{2}-\d{2})\/$/;
const METHODS = new Set(["passkey", "enrollment", "recovery"]);
const BROWSERS = [
  [/Edg(?:e|A|iOS)?\//i, "Edge"],
  [/(?:OPR|OPiOS)\//i, "Opera"],
  [/(?:Firefox|FxiOS)\//i, "Firefox"],
  [/(?:Chrome|CriOS)\//i, "Chrome"],
  [/Safari\//i, "Safari"],
];
const PLATFORMS = [
  [/Android/i, "Android"],
  [/iPhone|iPad|iPod/i, "iOS"],
  [/CrOS/i, "ChromeOS"],
  [/Windows/i, "Windows"],
  [/Macintosh|Mac OS/i, "macOS"],
  [/Linux/i, "Linux"],
];
const ACCEPTED_DEVICES = new Set([
  "Unknown device",
  ...BROWSERS.flatMap(([, browser]) => [browser, ...PLATFORMS.map(([, platform]) => browser + " · " + platform)]),
  ...PLATFORMS.map(([, platform]) => platform),
]);

const dateKey = (now) => new Date(now).toISOString().slice(0, 10);

export function sessionDevice(request) {
  const agent = (request.headers.get("user-agent") || "").slice(0, 400);
  const browser = BROWSERS.find(([pattern]) => pattern.test(agent))?.[1];
  const platform = PLATFORMS.find(([pattern]) => pattern.test(agent))?.[1];
  return [browser, platform].filter(Boolean).join(" · ") || "Unknown device";
}

export function sessionKeyForId(id) {
  if (typeof id !== "string") return null;
  const match = SESSION_ID.exec(id);
  return match ? "sessions/" + match[1] + "/" + match[2] : null;
}

function activity(key, session, cutoff, now) {
  const match = SESSION_KEY.exec(key);
  if (!match || !session || !Number.isFinite(session.expires)) return null;
  const issuedAt = session.issuedAt ?? session.expires - SESSION_MS;
  if (!Number.isFinite(issuedAt) || issuedAt < cutoff || issuedAt > now) return null;
  // Only an opaque management ID is shared. The browser cookie has a different,
  // random token whose digest is part of this record key.
  return {
    id: match[1] + "." + match[2],
    email: session.email,
    issuedAt: new Date(issuedAt).toISOString(),
    device: ACCEPTED_DEVICES.has(session.device) ? session.device : "Unknown device",
    method: METHODS.has(session.method) ? session.method : "unknown",
  };
}

async function* sessionRows(store, prefix) {
  for await (const page of store.list({ prefix, paginate: true })) {
    for (let offset = 0; offset < page.blobs.length; offset += 20) {
      const rows = await Promise.all(page.blobs.slice(offset, offset + 20).map(async ({ key }) =>
        ({ key, session: await store.get(key, { type: "json" }) })));
      yield* rows;
    }
  }
}

export async function listSessionHistory({ store, currentKey, now, includeOwner, checkSession }) {
  const cutoff = now - SESSION_HISTORY_DAYS * DAY_MS;
  const currentDayRange = dateKey(now - SESSION_MS);
  const { directories } = await store.list({ directories: true, prefix: "sessions/" });
  const history = [];
  const active = [];
  const days = [...new Set(directories)].filter((dir) => {
    const match = SESSION_DIRECTORY.exec(dir);
    return match && match[1] >= dateKey(cutoff);
  }).sort().reverse();
  for (const directory of days) {
    const couldBeActive = directory.slice("sessions/".length, -1) >= currentDayRange;
    if (!couldBeActive && history.length >= HISTORY_LIMIT) break;
    const daily = [];
    for await (const { key, session } of sessionRows(store, directory)) {
      if (!session || !includeOwner(session.email)) continue;
      const item = activity(key, session, cutoff, now);
      if (!item) continue;
      const live = couldBeActive && session.expires > now && !session.revokedAt && await checkSession(session);
      // A registration stages its session before the credential is committed.
      // Do not show an unfinished registration as a successful sign-in.
      if (session.provisional && !live) continue;
      if (live) active.push({ ...item, expiresAt: new Date(session.expires).toISOString(), current: key === currentKey });
      daily.push(item);
    }
    daily.sort((first, second) => second.issuedAt.localeCompare(first.issuedAt));
    history.push(...daily.slice(0, Math.max(0, HISTORY_LIMIT - history.length)));
  }
  active.sort((first, second) => second.issuedAt.localeCompare(first.issuedAt));
  return { active, history, historyDays: SESSION_HISTORY_DAYS };
}
