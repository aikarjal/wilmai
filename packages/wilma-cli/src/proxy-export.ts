import { open } from "node:fs/promises";
import { NetworkError } from "@wilm-ai/wilma-client";

const invalid = (message: string) => new NetworkError(message, { code: "PROXY_CONFIG" });

// Read a proxyctl file as data, never as shell syntax. Bind rotations to the
// original gateway and school so replacing a mount cannot change the route.
export async function readProxyExport(path: string) {
  const file = await open(path, "r").catch(() => {
    throw invalid("Cannot open the agent file. Keep it mounted and readable by the service user.");
  });
  let raw: string;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 4096 ||
        (process.getuid && ((info.mode & 0o077) || ![0, process.getuid()].includes(info.uid)))) {
      throw invalid("Use a private agent file owned by the service user or root (chmod 600).");
    }
    raw = await file.readFile("utf8");
  } finally {
    await file.close();
  }
  const fields = new Map<string, string>();
  const malformed = invalid("Expected a single proxyctl agent export. Check the tenant, gateway and token fields.");
  for (const line of raw.split(/\r?\n/)) {
    if (!line || (line.startsWith("# ") && !line.startsWith("# WILMAI_TENANT_HOST="))) continue;
    const match = /^(WILMAI_PROXY|WILMAI_PROXY_TOKEN|# WILMAI_TENANT_HOST)=([^\s]+)$/.exec(line);
    if (!match || fields.has(match[1])) throw malformed;
    fields.set(match[1], match[2]);
  }
  const url = fields.get("WILMAI_PROXY");
  const token = fields.get("WILMAI_PROXY_TOKEN");
  const tenant = fields.get("# WILMAI_TENANT_HOST");
  if (!url || !/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(url) || !token || !/^[a-f0-9]{64}$/.test(token) ||
      (tenant && tenant !== "directory" && !/^[a-z0-9-]+\.inschool\.fi$/.test(tenant))) throw malformed;
  try {
    return { url: new URL(url).origin, tenant, token };
  } catch {
    throw malformed;
  }
}
