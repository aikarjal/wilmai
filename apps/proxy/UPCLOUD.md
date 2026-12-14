# Run your own WilmAI proxy on UpCloud

Try direct access first. Schools have different network policies. If you see `login_blocked`, stop retrying and check with the school. Use a relay only when the school, network and agent provider permit it. There is no shared WilmAI proxy.

**Already have a proxy?** Skip server setup and [connect Home or an agent](README.md#set-up-once). Otherwise you’ll need a Linux machine you control, a hostname and access to its DNS. The installer uses a prebuilt Linux image for AMD64 or ARM64. You can also use [another VPS or a home server](#other-hosts).

## Give this to your agent

> Follow this guide for a private WilmAI relay. Confirm the hostname, allowed school(s) and client names with me. Check for an existing deployment first. Ask before spending money, changing DNS or firewall rules, or accepting terms. Keep credentials out of chat and logs. Verify the download, run unattended setup, then check the relay locally. Ask before contacting a school. Report what passed from each actual client, including scheduled workers, without showing student data.

## 1. Prepare the server

1. In UpCloud, [deploy a Cloud Server](https://upcloud.com/docs/guides/deploy-server/) with Ubuntu 24.04 LTS, public IPv4 and your SSH public key. Choose an allowed location such as Helsinki for a Finnish school. Review the ongoing cost. Use a dedicated machine with ports 80 and 443 free. Skip provisioning if you already have one.
2. Connect by SSH, verify the host key and confirm key access in a second session before tightening rules. Apply OS updates. Use `ip -4 address` to identify the server interface address. The public setup below assumes the public IPv4 is assigned to that interface.
3. Create a DNS **A** record for your hostname pointing to that address. Choose DNS only if using Cloudflare. Remove any stale AAAA record for this hostname. Check the result with `getent ahostsv4 relay.example.org` after replacing the example name.
4. Review the [UpCloud firewall](https://upcloud.com/docs/guides/managing-firewall/) and host firewall together. Keep SSH available to administrators, allow inbound TCP 80 for certificate issuance and renewal, and TCP 443 for clients. For agents with changing addresses, 443 can be public with a separate token per client. Deny other unsolicited inbound traffic. Retain outbound access for DNS, packages, certificates, the registry and school HTTPS. Check provider rules because [Docker publishing can bypass UFW](https://docs.docker.com/engine/network/packet-filtering-firewalls/).

## 2. Install the verified release

Ensure Python 3, curl, tar and CA certificates are present. On the server, enter a root shell with `sudo -i` if needed. This first-install block stops if the installation already exists. It checks the [installer archive](https://github.com/aikarjal/wilmai/releases/tag/proxy-v0.3.2) before extraction. Compose pulls the image by digest during setup.

```sh
(
  set -eu
  umask 077
  test ! -e /opt/wilmai-proxy && test ! -L /opt/wilmai-proxy && test ! -e /usr/local/bin/wilma-proxy && test ! -L /usr/local/bin/wilma-proxy || { echo "Existing installation. See upgrades below."; exit 1; }
  work=$(mktemp -d)
  cd "$work"
  file=wilmai-proxy-0.3.2.tar.gz
  curl -fsSL "https://github.com/aikarjal/wilmai/releases/download/proxy-v0.3.2/$file" -o "$file"
  echo "c8e9f9b83cb0b368360571f5492ceb31ba3485733771cb80a57e9f5df8e11f48  $file" | sha256sum -c -
  mkdir -p /opt /usr/local/bin
  tar --no-same-owner -xzf "$file" -C /opt
  ln -s /opt/wilmai-proxy/proxyctl /usr/local/bin/wilma-proxy
  rm "$file"
  cd /
  rmdir "$work"
)
```

<details>
<summary>Verify the image signature or use your own deployment tooling</summary>

The [release workflow](https://github.com/aikarjal/wilmai/actions/workflows/release-proxy.yml) signs the multi-platform index. To verify the exact image with Cosign, run the following after checking the archive. For a custom deployment, use this image with the included Compose file and supply the same TLS, token and destination settings. Pulling the image alone does not configure a server.

```sh
image=$(awk '/^    image: / {print $2}' /opt/wilmai-proxy/compose.yaml)
cosign verify --certificate-identity https://github.com/aikarjal/wilmai/.github/workflows/release-proxy.yml@refs/tags/proxy-v0.3.2 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com "$image"
```

</details>

For guided setup, run `wilma-proxy` in a private terminal. It can display newly created tokens. For automation, use the following command instead.

## 3. Configure the relay once

Replace the hostname, interface IPv4, contact email and client names. Use `--tenant school.inschool.fi` with the exact school host for one school. The example grants **every token** access to all hosts in the [bundled directory](src/schools.txt). Review the [Let’s Encrypt terms](https://letsencrypt.org/repository/) before using `--agree-tos`.

```sh
wilma-proxy setup --non-interactive --install-deps \
  --domain relay.example.org --bind 192.0.2.10 \
  --tenant directory --email admin@example.org --agree-tos \
  --agent home --agent worker --credentials-dir /root/wilmai-clients &&
wilma-proxy doctor
```

Setup installs missing dependencies on supported Ubuntu systems, configures Certbot renewal and writes private files for new clients. Rerunning preserves existing tokens and skips those files. If setup fails, check DNS and port availability before retrying. The local check does not prove that clients can reach the server or that the school accepts connections.

## 4. Connect and test

Transfer only the relevant file from `/root/wilmai-clients/` over a private channel. Never paste its contents into a prompt.

- **Home 0.5.0 or later** — Import `home.env` under **Advanced → Wilma connection**. Choose all schools or one, save and use **Check connection**. Delete temporary transfer copies.
- **CLI or MCP 2.8.0 or later** — Mount `worker.env` at a stable path readable only by the service account or root. Run the following as that account, replacing the school hostname. Keep the mounted file in place. The last check contacts the school without signing in.
- **Managed vault** — If the provider requires WebSocket credential substitution, follow the [WSS instructions](README.md#managed-agents-and-websockets) instead. Test inside the scheduled worker as well as the interactive agent.

```sh
wilma config proxy import /run/secrets/worker.env
wilma config proxy status
wilma config proxy doctor --tenant school.inschool.fi
```

With permission, confirm an existing session works using `wilma schedule today --json` privately. Avoid opening messages during testing because that can mark them read. See [client configuration](README.md#set-up-once) for per-school routing and troubleshooting.

## Other hosts

- **Hetzner or another VPS** — [Create an Ubuntu server](https://docs.hetzner.com/cloud/servers/getting-started/creating-a-server/) with an SSH key. Apply the same DNS, network and firewall checks at your provider. Continue at step 2. The installer needs no cloud API credentials.
- **Private Linux server at home** — Use a private interface reachable from every client, for example over a private VPN. Point the hostname there in private DNS. Use that address for `--bind`. For an existing trusted certificate matching the hostname, replace `--email` and `--agree-tos` with `--fullchain /path/fullchain.pem --key /path/privkey.pem`. This skips Certbot and the need for inbound port 80. Renew the certificate yourself and rerun setup with the renewed files. A cloud worker needs a route to the private server.

## Upgrades and removal

### Install the updater once

Automatic updates are **off by default**. The 0.3.2 installer includes the updater. If `sudo wilma-proxy --help` lists `updates`, skip to [choosing a policy](#choose-an-update-policy).

**Existing 0.3.1 installations** need a one-time management upgrade. Back up the current management files privately. Run this block as root on the server. It verifies the archive and replaces only the management files, leaving Compose, the running image, TLS files, tokens and the renewal hook in place.

```sh
(
  set -eu
  umask 077
  root=/opt/wilmai-proxy
  test -x "$root/proxyctl" && test -f "$root/compose.yaml" || exit 1
  work=$(mktemp -d)
  cd "$work"
  file=wilmai-proxy-0.3.2.tar.gz
  curl -fsSL "https://github.com/aikarjal/wilmai/releases/download/proxy-v0.3.2/$file" -o "$file"
  echo "c8e9f9b83cb0b368360571f5492ceb31ba3485733771cb80a57e9f5df8e11f48  $file" | sha256sum -c -
  tar --no-same-owner -xzf "$file"
  install -m 600 wilmai-proxy/prerequisites.py wilmai-proxy/updates.py "$root/"
  install -m 700 wilmai-proxy/proxyctl "$root/proxyctl"
  cd /
  rm -r "$work"
  "$root/proxyctl" update --check
)
```

These instructions assume a release installation in `/opt/wilmai-proxy`. Use `sudo ./proxyctl` from the installation directory if you have no `wilma-proxy` shortcut. A source build retains the local rebuild command and cannot use the automatic updater.

### Choose an update policy

Use a dedicated Linux host running systemd, rootful Docker Compose, Python 3.10+, `nsenter`, `ss`, time zone data and a configured TLS hostname. Keep the installation under root control. The first verification downloads Cosign 3.1.6 for Linux AMD64 or ARM64 and checks its pinned SHA-256. The updater needs outbound HTTPS for GitHub, GHCR and Sigstore. No inbound management port or GitHub SSH key is needed.

```sh
sudo wilma-proxy update --check
sudo wilma-proxy updates test
sudo wilma-proxy updates enable --interval 6 --window 03-05 --timezone Europe/Helsinki
sudo wilma-proxy updates status
```

The test verifies the current image signature and starts a temporary loopback relay. It uses a disposable credential. The example checks roughly every six hours with up to 15 minutes of jitter and deploys only between 03:00 and 05:00 Helsinki time. The default is one daily check with a 03:00–05:00 UTC window. Intervals can be 6, 12 or 24 hours. Choose a same-day window and an IANA time zone.

With an updater-equipped installer, guided setup offers automatic updates. For unattended setup, add `--auto-update` to the setup command to enable the defaults. To set a different schedule, run `updates enable` as above after setup. Leave this option out unless the operator has approved unattended updates.

- Only stable **patch** releases in the installed major and minor series are eligible. The updater checks published GitHub releases with installer assets and verifies the exact digest against the release workflow and tag using [Cosign](https://docs.sigstore.dev/cosign/verifying/verify/). It never follows `latest` or runs downloaded installer scripts.
- Staging checks TLS, unauthenticated CONNECT rejection, authenticated destination rejection and a WebSocket ping/pong. The live checks use a temporary token and repeat the WebSocket check only where diagnostics are enabled. These tests do not connect to a school or verify school login.
- The updater defers a busy relay until a later eligible check. Replacing the container briefly interrupts availability. A failed check after switching restores the previous pin immediately. If the updater dies, systemd checks every 15 seconds and restores an unfinished switch after three minutes, or on restart after a reboot. Recovery needs working Docker, local images and disk space.
- A failed candidate or manually rolled-back image is skipped on subsequent automatic checks. Inspect `updates status` for recent history and the timer name. Check the corresponding systemd service journal for errors. Keep the two previous images available locally and avoid pruning rollback images.
- The updater only changes the image pin. Apply changes to the root-level management files, OS and Docker separately after review. Keep `.updates/` private and preserve it across upgrades.

### Manual deployment and rollback

| Action | Command |
| --- | --- |
| Stage and install the newest compatible patch now | `sudo wilma-proxy update` |
| Restore the previous locally retained image | `sudo wilma-proxy rollback` |
| Stop automatic checks while keeping crash recovery | `sudo wilma-proxy updates disable` |

To retry a failed image or approve a new minor or major series, review its release notes first and use `sudo wilma-proxy update --version X.Y.Z` with the exact newer version. Manual updates ignore the schedule. Rollback history begins with the first managed switch. After any change, run `sudo wilma-proxy doctor` and check a client where permitted.

### Retire a server

To retire a worker, run `sudo wilma-proxy token revoke worker` and remove its name from automation. Disable automatic checks and resolve any pending rollback before removing a server.

Before retiring the server, remove saved client routes, revoke tokens, remove the [renewal hook](README.md#set-up-a-private-relay), and stop the service with `sudo docker compose --project-directory /opt/wilmai-proxy down`. Remove obsolete DNS records and release any paid resources you no longer need.
