import { createHash } from "node:crypto";

// Stage 2: write only v2. While older programs still write v1, a login
// with a known password can find that entry without persisting its label.
const address = (baseUrl: string) => baseUrl.replace(/\/$/, "");

export function sessionKeyV1(baseUrl: string, username: string, password: string): string {
  return createHash("sha256").update(`${address(baseUrl)}\n${username.toLowerCase()}\n${password}`).digest("hex");
}

export function sessionKeyV2(baseUrl: string, username: string): string {
  return createHash("sha256").update(`wilmai-session-v2\n${address(baseUrl)}\n${username.toLowerCase()}`).digest("hex");
}

export interface SessionKeys {
  sessionKey: string;
  /** Read and remove only. Never save a session under this label. */
  legacyKey?: string;
  /** In memory only. Changing credentials must create a new client. */
  poolKey: string;
}

/** File and environment logins know the password, so both can migrate a legacy session. */
export function passwordLoginKeys(baseUrl: string, username: string, password: string): SessionKeys {
  const v1 = sessionKeyV1(baseUrl, username, password);
  return { sessionKey: sessionKeyV2(baseUrl, username), legacyKey: v1, poolKey: v1 };
}

export function keychainLoginKeys(baseUrl: string, username: string, credentialsStamp: string | null | undefined): SessionKeys {
  const v2 = sessionKeyV2(baseUrl, username);
  return { sessionKey: v2, poolKey: `${v2}|${credentialsStamp ?? ""}` };
}
