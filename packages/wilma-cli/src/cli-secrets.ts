import { editConfig, loadConfig } from "./config.js";
import { moveLoginToFile, moveLoginToKeychain, removeStrayTempFiles, whereSecretsAre, type MoveResult } from "./secret-moves.js";
import { effectiveSecretStore, keychainKind, keychainProblem, SecretStoreError, type SecretStoreSetting } from "./secret-store.js";
import type { Output } from "./index.js";

/** `wilma config secrets [file|auto|keychain]`: where saved passwords are kept, or a change of it (moving the logins). */
export async function handleSecrets(setting: SecretStoreSetting | undefined, out: Output) {
  let moved: MoveResult[] | undefined;
  let note: string | undefined;
  if (setting) {
    const problem = setting === "file" ? null : await keychainProblem();
    if (setting === "keychain" && problem) {
      throw new SecretStoreError("unavailable", `There's no keychain WilmAI can use on this computer (${problem}). Nothing was changed.`);
    }
    await editConfig((config) => {
      config.secretStore = setting;
    });
    const config = await loadConfig();
    moved = [];
    if (setting === "file") {
      for (const p of config.profiles) if (p.secrets || config.keychainLogins?.[p.id]) moved.push(await moveLoginToFile(p.id));
    } else if (problem) {
      note = `There's no keychain WilmAI can use on this computer (${problem}). Saved passwords stay in WilmAI's file.`;
    } else {
      for (const p of config.profiles) if (!p.secrets) moved.push(await moveLoginToKeychain(p.id));
      if (moved.some((m) => m.outcome === "moved")) {
        await removeStrayTempFiles();
        note = "Older copies of WilmAI's file (backups, synced dotfiles) may still hold the passwords; changing your Wilma password makes them useless.";
      }
    }
    if (moved.some((m) => m.outcome === "failed")) process.exitCode = 4;
  }
  const config = await loadConfig();
  const problem = await keychainProblem();
  const envOverride = process.env.WILMAI_SECRET_STORE?.trim() || null;
  const logins = whereSecretsAre(config).map(({ id: _id, ...rest }) => rest);
  const result = {
    setting: effectiveSecretStore(config.secretStore, {}),
    ...(envOverride ? { envOverride } : {}),
    keychain: { kind: keychainKind(), usable: !problem, ...(problem ? { problem } : {}) },
    logins,
    ...(moved ? { moved: moved.map(({ id: _id, ...m }) => m) } : {}),
    ...(note ? { note } : {}),
  };
  out.data(result, () => {
    const place = (store: string) => (store === "keychain" ? `the ${keychainKind()}` : store === "file" ? "WilmAI's file" : "somewhere this version doesn't know");
    const lines = [
      `New logins are saved in: ${result.setting === "file" ? "WilmAI's file" : result.setting === "keychain" ? `the ${keychainKind()}` : `the ${keychainKind()} where it can be used, else WilmAI's file`} (setting: ${result.setting}${envOverride ? `; WILMAI_SECRET_STORE=${envOverride} for this process` : ""}).`,
      `Keychain on this computer: ${problem ? `can't be used (${problem})` : `${keychainKind()}, can be used`}.`,
    ];
    if (logins.length) {
      lines.push("Saved logins:");
      for (const login of logins) lines.push(`  ${login.username} @ ${login.wilma}: ${place(login.store)}${login.hasTotp ? ", with an authenticator key" : ""}`);
    }
    for (const m of moved ?? []) {
      if (m.outcome === "moved") lines.push(`Moved ${m.username} @ ${m.wilma} to ${m.to === "keychain" ? `the ${keychainKind()}` : "WilmAI's file"}.${m.message ? ` ${m.message}` : ""}`);
      else if (m.outcome !== "already") lines.push(`Not moved: ${m.username} @ ${m.wilma}: ${m.message ?? m.outcome}`);
    }
    if (note) lines.push(note);
    return lines.join("\n");
  });
}
