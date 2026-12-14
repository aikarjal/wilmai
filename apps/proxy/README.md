# Self-hosted HTTPS proxy for WilmAI

**Start with direct access.** Most users can skip this guide. Each city or school sets its own Wilma access policy. Even the same Muse or Instinct runtime can work for one tenant and be blocked by another. On `login_blocked`, stop retrying. The server refused the network before receiving a password. Check the school's rules and use an allowed network first. A password error, MFA prompt or timeout alone does not establish a block.

Only use a relay for a blocked tenant where the school, network operator and agent provider permit it. The operator supplies the server and issues tokens. A shared hosted service is planned, subject to privacy, data processing and abuse prevention review. WilmAI supplies no shared endpoint or tokens.

**[Install on UpCloud, another VPS or a private Linux server](UPCLOUD.md)**. The release installer pulls a signed [Docker image](https://github.com/aikarjal/wilmai/pkgs/container/wilmai-proxy) pinned by digest. No repository checkout or local build is required. If you have an existing gateway, start below.

For a prebuilt installation, [enable optional automatic patch updates](UPCLOUD.md#install-the-updater-once). The updater verifies signed digests, tests on loopback and restores the previous image if the switch fails. The original 0.3.1 installer needs a one-time management file upgrade.

## Set up once

These instructions cover relay 0.3.1, Home 0.5.0 Beta and CLI 2.8.0. CLI 2.7.0 uses the [process environment](#connect-an-agent). Check support with `wilma config proxy --help`.

Choose an exact school hostname for a restricted relay, or `--tenant directory` for one gateway covering the [bundled school directory](src/schools.txt). The directory is an explicit list of exact HTTPS destinations on port 443. Every token on that relay gets the same destination policy. Existing installations keep the chosen school until the operator changes it. Verify the school and provider permit use.

Give each installation a separate token. Use the same gateway with independent Home, CLI and agent credentials. No operating-system proxy changes are needed. Claude Desktop's packaged extension ignores saved CLI routes. Its own explicit proxy environment still works.

### Desktop Home

Create a dedicated file from the installed relay in a private directory. Use a new agent name. Keep the file off shared drives and transfer it privately.

```sh
(umask 077 && set -C && sudo ./proxyctl token create home > home.env)
```

In Home settings or sign-in settings expand **Advanced → Wilma connection**. Choose **Import proxy file…**, review the gateway, choose **All schools** or one school and save. For an exact-school export, Home limits the selection to that school. Select a school and use **Check connection**. No password is sent during the check. Home uses HTTPS CONNECT. Its keychain holds the token separately from login credentials. Once saved, remove the private transfer copies. Use **Remove proxy** to undo a selection. The server token remains active until revoked.

Only desktop Home's Wilma requests use these settings. They do not change AI calls, downloads outside Wilma, the browser, CLI or agents. Home and the CLI may still reuse a Wilma session on the same computer. The proxy setting is independent.

### CLI or agent

Run once as the service user. Mount its own private agent file in a stable location, readable only by the service user or root. The CLI keeps a reference to the file, so **keep the file in place**. It rereads tokens on new commands and MCP data calls. A changed gateway needs a new import.

```sh
wilma config proxy import /run/secrets/agent.env
wilma config proxy status
wilma config proxy doctor --tenant school.inschool.fi
wilma schedule today --json
```

A directory export sets the default for all schools. An exact-school export sets only that school's route. For older files without a school add `--tenant school.inschool.fi`. With a raw token file or a managed vault, choose one of these alternatives.

```sh
wilma config proxy set --url https://relay.example.org --token-file /run/secrets/wilma-token
wilma config proxy set --url https://relay.example.org --token-env RELAY_TOKEN
wilma config proxy set --url wss://relay.example.org --token-helper "$HOME/.local/bin/wilma-token" --upstream auto
```

- Add `--tenant school.inschool.fi` to override the default for one school. A failed route never retries directly or through another route. Remove the override with `wilma config proxy remove --tenant school.inschool.fi`. The default then applies. Remove the default with `wilma config proxy remove`. Check `status` for remaining routes. External credentials are left intact.
- Ordinary `wilma mcp` and CLI commands share settings in the same installation. For separate agents or other MCP hosts on one machine use distinct service users or private `WILMAI_CONFIG_PATH` directories. Persist the config directory across restarts. Keep it trusted because it can name a credential helper.
- A raw file contains just the token with an optional newline. For environment secrets supply the variable **name** and restart the service after changing its environment. A helper is an absolute executable path. It receives no arguments and prints one raw token or placeholder within ten seconds. On Unix use a private directory, owner service user or root, no group or other writes. The helper receives only HOME, PATH, USER, TMPDIR, SystemRoot and XDG_RUNTIME_DIR when available.
- For Muse, the agent can create a small executable in persistent home using its connector API. Scope the raw token to the gateway host and `X-Wilma-Proxy-Token`. The helper prints only the current placeholder. Keep using ordinary commands. Only use `--upstream auto` when WSS requires the worker's approved HTTPS_PROXY or https_proxy.
- Clear old `WILMAI_PROXY`, `WILMAI_PROXY_TOKEN` and `WILMAI_PROXY_UPSTREAM` variables before testing. They override saved routes as a group. Check `envOverride` in status.
- Run `doctor` from the worker. It checks configuration, credential access and the actual tunnel with a cookie-free request to the school login page. It reports both TLS connections on success. A closed tunnel can obscure the exact reason for failure. The shorter `test` checks the same path. Neither proves school login. Verify with a private schedule read.

### Managed worker with a vault

If the worker already has a connector for a WebSocket gateway, run these commands once under the same account and configuration directory as the scheduled job. Replace the example gateway, helper path and school. The helper should request a fresh credential from the platform’s vault each time. Use the platform’s approved egress configuration. Omit `--upstream auto` if the worker connects directly to the gateway.

```sh
wilma config proxy set --url wss://relay.example.org --token-helper /opt/bin/wilma-vault-token --upstream auto
wilma config proxy status --json
wilma config proxy doctor --tenant school.inschool.fi --json
```

Check that `envOverride` is false and the doctor reports `reachable`. Then run `wilma schedule today --json` privately from the actual scheduled job. Future commands need no wrapper. If only one school requires the proxy, add `--tenant school.inschool.fi` to the initial `set` command. For a service that injects a raw token into its environment, replace the helper option and its path with `--token-env RELAY_TOKEN`.

## Connect an agent

| Situation | Configuration | Minimum CLI/MCP and Node client |
| --- | --- | --- |
| Direct access works | Leave all proxy variables unset | No proxy support needed |
| Approved HTTPS forward proxy | `WILMAI_PROXY=https://relay.example.org` for CONNECT | 2.6.0 and 1.11.0 |
| Managed agent needs a WebSocket handshake | `WILMAI_PROXY=wss://relay.example.org` with a WSS-capable relay (this source, 0.2.0+) | 2.7.0 and 1.12.0 |

Use your own gateway origin, optionally with a port. Omit paths, queries and credentials. If you have a compatible proxy, skip server setup. Otherwise [install the relay](#set-up-a-private-relay) and issue one token per agent. The installer outputs an HTTPS origin for CONNECT. For WSS change the scheme to `wss://` and follow the vault instructions below.

For CONNECT, supply the raw token in `WILMAI_PROXY_TOKEN`. The client adds the Bearer prefix in `Proxy-Authorization`. This relay requires authentication. Omit the token only for a different proxy that does not require one.

Set variables privately for the process launching `wilma` or `wilma mcp`. They affect all Wilma sessions there, so isolate the affected tenant in a separate process. Never put secrets in prompts, command arguments or checked-in files. WilmAI does not automatically select a proxy from generic environment variables. Failed tunnels never fall back to direct access. Third-party downloads and update checks remain separate. This does not configure a browser or WilmAI Home.

## Managed agents and WebSockets

Muse worked with the following configuration in a live schedule test. For Instinct or another agent, first confirm the provider supports WebSocket upgrades, binary frames, a separate TLS session to the school and the required credential placement. A diagnostic handshake alone cannot verify school login.

1. Set `WILMAI_PROXY=wss://relay.example.org` using your own gateway hostname. Omit the path. An `https://` origin continues to select CONNECT.
2. Store the raw relay token in the agent vault. Scope it to the gateway host and the complete `X-Wilma-Proxy-Token` header value on the HTTPS upgrade. Set `WILMAI_PROXY_TOKEN` to the vault placeholder, or use the raw token in a private environment without header substitution.
3. If the agent requires an outbound HTTP or HTTPS proxy, explicitly pass its URL as `WILMAI_PROXY_UPSTREAM` in the same process. For example, copy the runtime's approved `HTTPS_PROXY` value privately. Leave this unset for direct access to the gateway. Node clients can use `createProxyTransport(wssOrigin, token, upstream)`.
4. Restart the CLI or MCP process. A fresh Wilma login can sign the user out on other devices. Run `wilma schedule today --json` or the read-only MCP tool `wilma_schedule`. Keep the output private. A vault that can only insert Wilma login credentials by inspecting HTTP requests cannot insert them inside the encrypted school connection.

The client requests `/v1/tunnel/<school-host>:443` over WSS, verifies the gateway certificate and then verifies the school's certificate inside the binary stream. The relay permits only its configured school or the bundled directory, according to the operator’s selection. It sees connection metadata and the proxy token during authentication. The client never retries over a different transport. The WSS route is independent of the optional diagnostics.

## Set up a private relay

For a prebuilt image, use the [installer guide](UPCLOUD.md). To build from source, start from a root-controlled copy of this directory on a dedicated Linux host and run the launcher. Keep it in a stable location such as `/opt/wilmai-proxy`. On a new installation it opens setup. On subsequent runs it offers a menu to check the relay and manage agents.

```sh
sudo ./proxyctl
```

Start with a dedicated Ubuntu 24.04 or 26.04 server running systemd and Python 3.10 or later. The installer offers to install missing Ubuntu packages for Docker, Compose, Buildx, OpenSSL and Certbot, and to start Docker and enable certificate renewal. It checks the resulting commands and services before starting the relay. You can also prepare these dependencies yourself. Use a rootful local Docker daemon.

1. Keep SSH restricted to your administration network. Prefer limiting TCP 443 to known clients when possible. For changing client addresses see [public HTTPS](#public-https-for-private-agents). Allow TCP 80 for [Let's Encrypt HTTP validation](https://letsencrypt.org/docs/challenge-types/#http-01-challenge). Certbot needs that port free during issuance and renewal. The wizard leaves firewall and DNS settings alone.
2. Enter one tenant such as `school.inschool.fi` or `directory` for all listed schools, your proxy hostname and the local IPv4 to bind. The default `127.0.0.1` is local only. Remote agents need a reachable, access-controlled interface.
3. Review the settings. Certbot handles certificate issuance and prompts for any required account setup. The wizard starts Docker Compose and checks TLS, authentication and rejection of an unapproved host without contacting Wilma.
4. Type agent names such as `muse instinct`. Use the [agent configuration](#connect-an-agent) for the chosen transport. Tokens are displayed once. If you skip this step the new relay denies all clients until you create a token.

Keep the installation under root control. The timer runs Certbot and a [deploy hook](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates) for this hostname installs the renewed key pair, restarts the container and checks TLS. The restart interrupts existing tunnels. A failed health check restores the previous pair. Investigate failed renewals before expiry. Removing an installation also requires removing its `/etc/letsencrypt/renewal-hooks/deploy/wilmai-<hostname>` hook. Keep the host and image patched.

## Set up from automation

Run as root from the installation directory. The same flags work with `./setup.sh` (omit the word `setup`). The following example uses automatic HTTPS. Replace the sample values, review the [ACME subscriber agreement](https://letsencrypt.org/repository/) and only supply `--agree-tos` if authorized to accept it.

```sh
./proxyctl setup --non-interactive --install-deps \
  --tenant school.inschool.fi --domain relay.example.org \
  --email admin@example.org --agree-tos \
  --agent muse --agent instinct \
  --credentials-dir /root/wilmai-agents
```

The bind address defaults to loopback. For a reachable private interface, specify `--bind` with that interface's IPv4 address. The installer checks local binding and DNS resolution for automatic HTTPS. It cannot verify your provider's firewall. It leaves DNS and provider firewall rules alone. Certbot temporarily listens on port 80. Docker publishes port 443 on the selected address when the relay starts.

- Omit `--install-deps` to fail on missing dependencies without changing system packages or services. To use an existing certificate, replace `--email` and `--agree-tos` with `--fullchain /path/fullchain.pem --key /path/privkey.pem`. Keep `--domain` for the agent endpoint. This mode skips Certbot.
- Standard output contains a JSON summary on success. Diagnostics go to standard error. Treat a nonzero exit as a failure. No interactive input is needed.
- Each new agent gets a separate file such as `/root/wilmai-agents/muse.env` with mode 0600. The destination must be an absolute private directory outside the installation. After copying to the appropriate secret manager or private mount, remove temporary plaintext copies. Keep files referenced by the CLI in place. Keep these files out of build artifacts, chat and logs.
- Rerunning preserves existing tokens and skips those agents, even if you have removed their output files. It refuses to overwrite a file for a new agent. Remove revoked names from your setup script to avoid creating fresh credentials for them. Omitting a name does not revoke it. Updates can restart the container.

Example result on a fresh install

```json
{"tenant":"school.inschool.fi","bind":"127.0.0.1","domain":"relay.example.org","tls":"certbot","created":["muse","instinct"],"agents":["instinct","muse"]}
```

## Public HTTPS for private agents

For authorized agents without stable outbound IPs, the TLS endpoint can be internet reachable while access remains restricted to token holders. Use one token per agent and keep the tokens in their respective secret stores. Keep the administration interface private. The relay has no web management API.

1. Point a DNS A record at the server. Use DNS-only mode with Cloudflare. The endpoint must support HTTPS CONNECT directly.
2. Start with restricted access. Choose the server interface in setup and verify `sudo ./proxyctl status`. Test each agent credential and revoke unused credentials including `legacy` after migration.
3. If you choose to accept connections from any source, allow inbound TCP 443 at the provider and host. Keep TCP 22 limited to administrators. Check the provider firewall and [Docker's packet filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/) because publishing a container port can bypass UFW.
4. Verify a read through the configured CLI. An invalid token must fail. Confirm the settings again after host changes and keep the relay updated. Never publish your own address or token as a service for strangers.

### Default limits

| Resource | Limit |
| --- | --- |
| New connections per source IP | Burst of 30, replenished by one each second |
| Simultaneous authentication attempts | 6 per IP and 32 total, with 5 seconds for TLS and the initial request |
| Failed authentication | 5 missing or invalid credentials in a 30-second window trigger a 30-second pause for that IP |
| Authenticated tunnels | 8 per token and 64 total, including upstream connection attempts |
| Upstream connection and tunnel lifetime | 10 seconds to connect and 10 minutes per tunnel |

The relay closes throttled connections before TLS. Excess authenticated tunnels receive HTTP 429. Agents sharing an outbound IP share its connection allowance. The relay tracks up to 4,096 source addresses in memory, expires idle entries and does not persist the counters. These limits reduce resource use. They do not guarantee availability against a distributed attack.

## Manage agents

Use the menu or these equivalent commands from the same directory.

```sh
sudo ./proxyctl status
sudo ./proxyctl token create muse
sudo ./proxyctl token create instinct
sudo ./proxyctl token list
sudo ./proxyctl token rotate muse
sudo ./proxyctl token revoke instinct
```

Create and rotate print private credentials. Use a private terminal without output logging. Only a name and a SHA-256 digest of each randomly generated 256-bit token are stored in `secrets/tokens`. If a secret is lost, rotate it and update that agent. Changes apply on the next CONNECT or WebSocket handshake. Existing tunnels can stay open for up to ten minutes. To end all tunnels immediately after a revocation run `sudo docker compose restart proxy`.

## Bring your own certificate or upgrade a private installation

If you manage certificates yourself, use the existing four-argument setup command. It accepts a PEM chain and unencrypted PEM key, and skips Certbot. Choose a hostname matching the certificate for `WILMAI_PROXY`. Keep TLS verification enabled. Rerun this command with fresh files before expiry.

```sh
sudo ./setup.sh school.inschool.fi 127.0.0.1 /path/to/fullchain.pem /path/to/privkey.pem
```

Run `sudo ./proxyctl doctor` for local TLS, token presence, certificate expiry and renewal checks. After installing reviewed source files in place, `sudo ./proxyctl update` builds locally, starts Compose with the existing configuration and checks TLS and authentication. It does not fetch project updates or expand the destination policy. Recreating the container interrupts tunnels. For release bundles, follow the [upgrade and rollback instructions](UPCLOUD.md#upgrades-and-removal).

For an older relay, preserve the existing `.env` and `secrets/` directory, update the code and Compose file, and rerun setup in place. Custom deployments with prebuilt images must update their image too. Setup imports the existing shared token as `legacy` and removes the old plaintext file after verifying named-token support. The old token keeps working. Create a token for each client, switch them over, then run `sudo ./proxyctl token revoke legacy`. Never commit the secrets directory or copy it to a client.

## Boundaries

- Exact school or bundled directory under `inschool.fi`, port 443, public IPv4 upstream. Custom domains and unlisted destinations are refused.
- The client verifies both TLS connections independently. The relay authenticates CONNECT or the WebSocket handshake and forwards encrypted bytes. It has no Wilma decryption key and writes no traffic logs. The operator can still observe the client IP, proxy token, destination, timing and volume. A host administrator can enable recording and providers may retain metadata.
- Limit credentials to trusted clients. Anyone with an active token can open a tunnel to the configured endpoint. Multiple sites may share that IP and the relay cannot enforce the site inside encrypted traffic. A public service would require separate access controls, abuse handling, and privacy and data processing review.
- For `PROXY_CONFIG`, check the endpoint and any empty variables. For `PROXY_CONNECTION`, check reachability, both certificate chains, token and exact tenant. Keep certificate verification enabled.

## Node SDK

Pass the transport explicitly. Close it when all work with the session has finished.

```ts
import { createProxyTransport, WilmaClient } from "@wilm-ai/wilma-client";

const transport = createProxyTransport(
  process.env.WILMAI_PROXY!,
  process.env.WILMAI_PROXY_TOKEN,
  process.env.WILMAI_PROXY_UPSTREAM,
);
try {
  const client = await WilmaClient.login(profile, undefined, { transport });
  // Use the client here.
} finally {
  await transport.close();
}
```

## Diagnose a managed agent connection

For a temporary compatibility check, set `WILMAI_DIAGNOSTICS=1` in the Compose environment and recreate the proxy. This interrupts existing connections. Remove the setting and recreate the proxy after testing. Both routes are disabled by default.

- `GET /v1/auth-check` returns 204 with valid credentials.
- `GET /v1/ws-check` requires a WebSocket upgrade over HTTPS. On 101, send the single text message `ping` within five seconds. The gateway replies `pong` and closes.

For the checks, use exactly one of `Proxy-Authorization` or `X-Wilma-Proxy-Token` with the raw token or its Bearer form. Missing or invalid credentials return 401 on a well-formed probe. The same rate limits apply as for CONNECT. Keep vault credentials scoped to your gateway, disable redirects and never print request headers. These probes stay on the gateway. They cannot establish a Wilma connection or verify whether a provider permits carrying TLS over WebSockets. The normal CONNECT protocol still requires `Proxy-Authorization: Bearer <token>`.
