import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { getConfigPath } from "./config.js";

/*
 * Wilma sessions saved between commands. Wilma allows one live session per
 * account and every login cancels the previous one — which also logs the
 * parent out of Wilma in their own browser, and with two-step verification
 * needs a fresh code. So commands (and the local MCP server) continue the last
 * session instead of logging in each time, and log in again only when Wilma
 * has ended it.
 *
 * A saved session gives the same access as the saved password, so it lives
 * next to it with the same protection: a file only this user can read. Set
 * WILMAI_NO_SESSION_CACHE=1 to log in on every command instead.
 */

/** A session older than this is not tried (Wilma ends idle sessions anyway). */
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

export interface SessionStore {
  load(key: string, legacyKey?: string): Promise<string | null>;
  save(key: string, state: string, legacyKey?: string): Promise<void>;
  remove(key: string, legacyKey?: string): Promise<void>;
}

/**
 * `by`: which WilmAI program saved it ("cli", "mcp", "home"), so a parent can
 * see who started a session. `login`: the saved login's id, set by 2.5.0 while
 * moving a login to the keychain. Old interrupted moves can still be cleaned up.
 */
type Saved = Record<string, { state: string; savedAt: number; by?: string; login?: string }>;

let savedBy = "cli";

/** Name this program in the sessions it saves (the MCP server says "mcp"). */
export function nameSessionOwner(name: string): void {
  savedBy = name;
}

function sessionsPath(): string {
  return resolve(dirname(getConfigPath()), "wilmai-sessions.json");
}

async function readAll(): Promise<Saved> {
  try {
    const data = JSON.parse(await readFile(sessionsPath(), "utf8")) as Saved;
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

// Parallel lookups can now migrate different logins. Serialize read-modify-write
// operations in this process so one login cannot undo another's migration.
let pending = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
  const result = pending.then(run);
  pending = result.then(() => {}, () => {});
  return result;
}

/** Also used by Home's development bridge, which shows the session's age and owner. */
export function readSessionEntry(key: string, legacyKey?: string) {
  return serialized(async () => {
    if (process.env.WILMAI_NO_SESSION_CACHE === "1") return null;
    const all = await readAll();
    const now = Date.now();
    const valid = (entry?: Saved[string]) =>
      entry && typeof entry.state === "string" && Number.isFinite(entry.savedAt) && now - entry.savedAt <= SESSION_TTL_MS ? entry : null;
    const current = valid(all[key]);
    const old = legacyKey ? valid(all[legacyKey]) : null;
    const newest = old && (!current || old.savedAt > current.savedAt) ? old : current;
    if (legacyKey && legacyKey !== key && Object.hasOwn(all, legacyKey)) {
      delete all[legacyKey];
      if (newest) all[key] = newest;
      // Preserve the session even if the cache is read-only. Retry cleanup next time.
      await writeAll(all).catch(() => {});
    }
    return newest && { state: newest.state, savedAt: newest.savedAt, by: typeof newest.by === "string" ? newest.by : null };
  });
}

export const fileSessionStore: SessionStore = {
  async load(key, legacyKey) {
    return (await readSessionEntry(key, legacyKey))?.state ?? null;
  },

  save(key, state, legacyKey) {
    return serialized(async () => {
      if (process.env.WILMAI_NO_SESSION_CACHE === "1") return;
      const all = await readAll();
      const now = Date.now();
      for (const [k, entry] of Object.entries(all)) {
        if (now - entry.savedAt > SESSION_TTL_MS) delete all[k];
      }
      if (legacyKey) delete all[legacyKey];
      all[key] = { state, savedAt: now, by: savedBy };
      await writeAll(all);
    });
  },

  remove(key, legacyKey) {
    return serialized(async () => {
      const all = await readAll();
      if (!(key in all) && !(legacyKey && legacyKey in all)) return;
      delete all[key];
      if (legacyKey) delete all[legacyKey];
      await writeAll(all);
    });
  },
};

async function writeAll(all: Saved): Promise<void> {
  const path = sessionsPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  // Temp file + rename: a parallel command never reads half a file.
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(all), { encoding: "utf-8", mode: 0o600 });
  await rename(tmp, path);
}

/** Delete the entries tagged with a login's id except `keep` (what a move interrupted before its last step left). */
export function removeTaggedSessions(login: string, keep: string): Promise<number> {
  return serialized(async () => {
    const all = await readAll();
    const gone = Object.keys(all).filter((key) => key !== keep && all[key]?.login === login);
    if (!gone.length) return 0;
    for (const key of gone) delete all[key];
    await writeAll(all);
    return gone.length;
  });
}

/** Forget every saved session (after clearing the config). */
export function clearSessions(): Promise<void> {
  return serialized(() => rm(sessionsPath(), { force: true }));
}
