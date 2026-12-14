# Self-hosted HTTPS proxy for WilmAI

For developers running the CLI, stdio MCP server or Node client on a network that cannot reach an otherwise accessible Wilma tenant. Use only where the school and network operator allow this route. Check access with the operator first. A VPS may also be refused by the tenant.

**Availability.** Build the relay from this repository. Connect with CLI 2.6.0 or later (including MCP) or `@wilm-ai/wilma-client` 1.11.0 or later. Operators run their own relay and issue their own tokens. A hosted service is planned, subject to privacy, data processing and abuse prevention review. WilmAI provides no shared endpoint, sign-up or access tokens.

## Connect an agent

If you already operate an HTTPS forward proxy supporting CONNECT, skip the server setup. Configure the process launching `wilma` or `wilma mcp` with these environment variables.

| Name | Value |
| --- | --- |
| `WILMAI_PROXY` | HTTPS origin such as `https://relay.example.org`, optionally with a port. No path, query or credentials. |
| `WILMAI_PROXY_TOKEN` | Raw bearer token from the operator's secret store. Required by this relay. Omit for an existing proxy that needs no token. |

For Muse, Instinct or another agent, the runtime must let you configure these variables privately and connect to the proxy. Use a separate process for each tenant. Never put secrets in prompts, command arguments or checked-in configuration. Restart the process and try `wilma students` or the MCP tool `wilma_account` with a configured account. Neither sends a message.

Leave both variables unset for direct access. WilmAI doesn't select a proxy from generic environment variables. Once enabled, the setting applies to all Wilma sessions in the process, including login. A failed tunnel never falls back to direct access. Third-party downloads and update checks remain separate. This does not configure a browser or WilmAI Home.

## Set up a private relay

From a root-controlled copy of this directory on a dedicated Linux host, run the launcher. Keep it in a stable location such as `/opt/wilmai-proxy`. On a new installation it opens setup. On subsequent runs it offers a menu to check the relay and manage agents.

```sh
sudo ./proxyctl
```

Start with a dedicated Ubuntu 24.04 or 26.04 server running systemd and Python 3.10 or later. The installer offers to install missing Ubuntu packages for Docker, Compose, Buildx, OpenSSL and Certbot, and to start Docker and enable certificate renewal. It checks the resulting commands and services before starting the relay. You can also prepare these dependencies yourself. Use a rootful local Docker daemon.

1. Keep SSH restricted to your administration network. Prefer limiting TCP 443 to known clients when possible. For changing client addresses see [public HTTPS](#public-https-for-private-agents). Allow TCP 80 for [Let's Encrypt HTTP validation](https://letsencrypt.org/docs/challenge-types/#http-01-challenge). Certbot needs that port free during issuance and renewal. The wizard leaves firewall and DNS settings alone.
2. Enter one tenant such as `school.inschool.fi`, your proxy hostname and the local IPv4 to bind. The default `127.0.0.1` is local only. Remote agents need a reachable, access-controlled interface.
3. Review the settings. Certbot handles certificate issuance and prompts for any required account setup. The wizard starts Docker Compose and checks TLS, authentication and rejection of an unapproved host without contacting Wilma.
4. Type agent names such as `muse instinct`. Copy each pair of environment variables into that agent's private runtime settings. Tokens are displayed once. If you skip this step the new relay denies all clients until you create a token.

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
- Each new agent gets a separate file such as `/root/wilmai-agents/muse.env` with mode 0600. The destination must be an absolute private directory outside the installation. Import each file into the appropriate secret manager and remove the plaintext copy after import. Keep these files out of build artifacts, chat and logs.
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
| Simultaneous authentication attempts | 6 per IP and 32 total, with 5 seconds for TLS and CONNECT |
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

Create and rotate print private credentials. Use a private terminal without output logging. Only a name and a SHA-256 digest of each randomly generated 256-bit token are stored in `secrets/tokens`. If a secret is lost, rotate it and update that agent. Changes apply on the next CONNECT. Existing tunnels can stay open for up to ten minutes. To end all tunnels immediately after a revocation run `sudo docker compose restart proxy`.

## Bring your own certificate or upgrade a private installation

If you manage certificates yourself, use the existing four-argument setup command. It accepts a PEM chain and unencrypted PEM key, and skips Certbot. Choose a hostname matching the certificate for `WILMAI_PROXY`. Keep TLS verification enabled. Rerun this command with fresh files before expiry.

```sh
sudo ./setup.sh school.inschool.fi 127.0.0.1 /path/to/fullchain.pem /path/to/privkey.pem
```

For an older relay, preserve the existing `.env` and `secrets/` directory, update the code and Compose file, and rerun setup in place. Custom deployments with prebuilt images must update their image too. Setup imports the existing shared token as `legacy` and removes the old plaintext file after verifying named-token support. The old token keeps working. Create a token for each client, switch them over, then run `sudo ./proxyctl token revoke legacy`. Never commit the secrets directory or copy it to a client.

## Boundaries

- One exact lowercase school hostname under `inschool.fi`, port 443, public IPv4 upstream. Other tenants, custom domains and cross-host login flows need a different deployment.
- The client verifies both TLS connections independently. The relay authenticates CONNECT and forwards encrypted bytes. It has no Wilma decryption key and writes no traffic logs. The operator can still observe the client IP, proxy token, destination, timing and volume. A host administrator can enable recording and providers may retain metadata.
- Limit credentials to trusted clients. Anyone with an active token can open a tunnel to the configured endpoint. Multiple sites may share that IP and the relay cannot enforce the site inside encrypted traffic. A public service would require separate access controls, abuse handling, and privacy and data processing review.
- For `PROXY_CONFIG`, check the endpoint and any empty variables. For `PROXY_CONNECTION`, check reachability, both certificate chains, token and exact tenant. Keep certificate verification enabled.

## Node SDK

Pass the transport explicitly. Close it when all work with the session has finished.

```ts
import { createProxyTransport, WilmaClient } from "@wilm-ai/wilma-client";

const transport = createProxyTransport(process.env.WILMAI_PROXY!, process.env.WILMAI_PROXY_TOKEN);
try {
  const client = await WilmaClient.login(profile, undefined, { transport });
  // Use the client here.
} finally {
  await transport.close();
}
```
