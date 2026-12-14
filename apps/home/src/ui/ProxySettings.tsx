import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { useApp } from "../data/store";
import { TENANTS } from "../data/tenants";
import { isDesktopApp } from "../wilma/transport";
import { t } from "../i18n";

type Routes = Record<string, string>;
type Preview = [string, string];
const schools = [...new Set(TENANTS.map(s => new URL(s.url).hostname))].sort();
const label = (key: string) => key === "*" ? t("All schools") : key;

export function ProxySettings({ compact = false }: { compact?: boolean }) {
  const account = useApp(s => s.snapshot?.account.baseUrl);
  const [routes, setRoutes] = useState<Routes>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [scope, setScope] = useState("*");
  const [host, setHost] = useState(account ? new URL(account).hostname : "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  if (!isDesktopApp) return null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (error) {
      setNotice(error === "Invalid proxy file" ? t("Choose a valid .env file exported for Home by the relay.")
        : error === "Home proxy connection failed" ? t("Could not reach this school. Check the gateway, token and allowed schools.")
        : error === "Direct" ? t("This school uses a direct connection.")
        : error === "Too many proxy settings" ? t("Remove an unused school override before adding another.")
        : t("Could not access Home’s proxy settings. Check your keychain and try again."));
    } finally {
      setBusy(false);
    }
  }

  const choose = () => run(async () => {
    const picked = await invoke<Preview | null>("proxy_choose");
    if (picked) {
      setScope(picked[0]);
      setPreview(picked);
    }
  });
  const apply = (key: string | null) => run(async () => {
    setRoutes(await invoke<Routes>("proxy_apply", { scope: key }));
    setPreview(null);
    if (key) {
      if (key !== "*") setHost(key);
      setNotice(t("Saved in Home’s keychain. You can remove the imported file."));
    }
  });
  const remove = (key: string) => run(async () => {
    setRoutes(await invoke<Routes>("proxy_remove", { scope: key }));
    setNotice(t("Removed from Home. Other saved routes still apply."));
  });
  const check = () => run(async () => {
    await invoke("proxy_check", { host });
    setNotice(t("Reached {host} through the proxy without signing in.", { host }));
  });
  const keys = Object.keys(routes);

  return (
    <section className={compact ? "connection-settings" : "card connection-settings"}>
      <details onToggle={e => {
        if (e.currentTarget.open) void run(async () => setRoutes(await invoke<Routes>("proxy_status")));
      }}>
        <summary>{t("Advanced")}</summary>
        <h3>{t("Wilma connection")}</h3>
        <p className="help-line">{t("Home connects directly by default. Only import a file from a trusted relay if your school allows it. This affects Home alone.")}</p>
        <fieldset disabled={busy} aria-busy={busy}>
          {keys.map(key => <div key={key} className="connection-row">
            <div><b>{label(key)}</b><br />{routes[key]}</div>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void remove(key)}>{t("Remove proxy")}</button>
          </div>)}
          {preview ? (
            <>
              <b>{preview[1]}</b>
              <label>{t("Use this gateway for")}
                <select className="input" value={scope} onChange={e => setScope(e.target.value)}>
                  {(preview[0] === "*" ? ["*", ...schools] : [preview[0]]).map(key => <option key={key} value={key}>{label(key)}</option>)}
                </select>
              </label>
              {routes[scope] && <small>{t("Saving will replace the gateway for this selection.")}</small>}
              <div className="connection-row">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void apply(scope)}>{t("Save")}</button>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => void apply(null)}>{t("Cancel")}</button>
              </div>
            </>
          ) : (
            <button type="button" className="btn btn-sm" onClick={() => void choose()}>{t("Import proxy file…")}</button>
          )}
          {keys.length > 0 && !preview && (
            <div className="connection-row">
              <select aria-label={t("School")} className="input" value={host} onChange={e => { setHost(e.target.value); setNotice(""); }}>
                <option value="">{t("Choose a school to test")}</option>
                {schools.map(s => <option key={s}>{s}</option>)}
              </select>
              <button type="button" className="btn btn-sm" disabled={!host} onClick={() => void check()}>{t("Check connection")}</button>
            </div>
          )}
        </fieldset>
        <div role="status" className="help-line">{notice}</div>
      </details>
    </section>
  );
}
