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

Ensure Python 3, curl, tar and CA certificates are present. On the server, enter a root shell with `sudo -i` if needed. This first-install block stops if the installation already exists. It checks the [installer archive](https://github.com/aikarjal/wilmai/releases/tag/proxy-v0.3.1) before extraction. Compose pulls the image by digest during setup.

```sh
(
  set -eu
  umask 077
  test ! -e /opt/wilmai-proxy && test ! -L /opt/wilmai-proxy && test ! -e /usr/local/bin/wilma-proxy && test ! -L /usr/local/bin/wilma-proxy || { echo "Existing installation. See upgrades below."; exit 1; }
  work=$(mktemp -d)
  cd "$work"
  file=wilmai-proxy-0.3.1.tar.gz
  curl -fsSL "https://github.com/aikarjal/wilmai/releases/download/proxy-v0.3.1/$file" -o "$file"
  echo "2345cf582614b488a6ab850d2de26e217c8d9ee7d914df1d8e8370250693efc1  $file" | sha256sum -c -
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
cosign verify --certificate-identity https://github.com/aikarjal/wilmai/.github/workflows/release-proxy.yml@refs/tags/proxy-v0.3.1 \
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

Run `sudo wilma-proxy doctor` to check the installed digest, credentials and certificate. Keep the OS patched. To retire a worker, run `sudo wilma-proxy token revoke worker` and remove its name from automation.

`sudo wilma-proxy update` reapplies the installed image. To change versions, verify the new release archive against its published checksum, back up the installation privately and unpack into a separate directory. Replace only `proxyctl`, `setup.sh`, `prerequisites.py` and `compose.yaml` in the original directory as root. Preserve `.env` and `secrets/`. Run `sudo wilma-proxy update` and repeat both checks. If needed, restore the previous four files and run update again.

Before retiring the server, remove saved client routes, revoke tokens, remove the [renewal hook](README.md#set-up-a-private-relay), and stop the service with `sudo docker compose --project-directory /opt/wilmai-proxy down`. Remove obsolete DNS records and release any paid resources you no longer need.
