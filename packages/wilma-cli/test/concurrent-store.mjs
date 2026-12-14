// Independent Node processes share the same config and session files.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

if (process.argv[2]) {
  const { fileSessionStore } = await import("../dist/session-store.js");
  const { editConfig } = await import("../dist/config.js");
  const id = process.argv[2];
  await fileSessionStore.load("v2-" + id, "v1-" + id);
  await editConfig(async (config) => {
    await new Promise((resolve) => setTimeout(resolve, 75));
    config.keychainLogins = { ...config.keychainLogins, [id]: id };
  });
  await fileSessionStore.save("new-" + id, id);
  await fileSessionStore.remove("remove-" + id);
} else {
  const dir = await mkdtemp(join(tmpdir(), "wilmai-writers-"));
  const config = join(dir, "config.json");
  const cache = join(dir, "wilmai-sessions.json");
  const ids = Array.from({ length: 6 }, (_, i) => String(i + 1));
  try {
    const saved = {};
    for (const id of ids) saved["v1-" + id] = saved["remove-" + id] = { state: id, savedAt: Date.now() };
    await writeFile(cache, JSON.stringify(saved));
    // Simulate a crashed native Home writer with an expired owner directory.
    await mkdir(cache + ".lock/" + "a".repeat(36), { recursive: true });
    await utimes(cache + ".lock", 1, 1);
    await Promise.all(ids.map((id) => promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), id], {
      env: { ...process.env, WILMAI_CONFIG_PATH: config, WILMAI_NO_SESSION_CACHE: "0" },
    })));
    assert.deepEqual(Object.keys(JSON.parse(await readFile(config, "utf8")).keychainLogins), ids);
    const entries = JSON.parse(await readFile(cache, "utf8"));
    for (const id of ids) {
      assert.equal(entries["v2-" + id]?.state, id);
      assert.equal(entries["new-" + id]?.state, id);
      assert.equal(entries["v1-" + id], undefined);
      assert.equal(entries["remove-" + id], undefined);
    }
    console.log("concurrent-store: all assertions passed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
