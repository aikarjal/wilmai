import { mkdir, readdir, rmdir, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";

// Shared with Home's SessionLock. Only hold across local file I/O. A unique
// child directory prevents two stale-lock cleaners from removing a new owner.
export async function withFileLock<T>(path: string, run: () => Promise<T>): Promise<T> {
  const lock = path + ".lock";
  const owner = lock + "/" + randomUUID();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      await mkdir(lock, { mode: 0o700 });
      await mkdir(owner, { mode: 0o700 });
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "ENOENT") throw err;
      if (Date.now() >= deadline) throw new Error("Timed out waiting for the WilmAI file lock");
      try {
        const owners = await readdir(lock);
        if (Date.now() - (await stat(lock)).mtimeMs > 60_000) {
          for (const id of owners) if (/^[0-9a-f-]{36}$/.test(id)) await rmdir(lock + "/" + id);
          await rmdir(lock);
        }
      } catch { /* Another writer released or reclaimed it. */ }
      await delay(10 + Math.random() * 20);
    }
  }
  try {
    return await run();
  } finally {
    await rmdir(owner);
    await rmdir(lock);
  }
}
