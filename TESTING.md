# Testing

wilmai uses two tiers of tests.

## 1) Offline tests (no credentials)

Safe for CI (`.github/workflows/ci.yml` runs them on Node 20 and 22). They use fixtures and mock Wilma servers on 127.0.0.1.

CI runs in UTC, so run them the same way before pushing (`TZ=UTC pnpm -r test`): "today" is Finland's date, and a test that reads the machine's date fails every evening after 21:00 UTC. Tests stay offline. CLIs they start use a temporary `WILMAI_CONFIG_PATH` and `WILMAI_NO_UPDATE_CHECK=1`. Tests disable the browser with `WILMAI_NO_BROWSER=1` or, for the MCP write tests on macOS and Linux, put a fake browser launcher on the test process's PATH. The launcher captures local URLs for the test to exercise against a mock school.

```bash
pnpm install
pnpm --filter @wilm-ai/wilma-client test   # parsers, login, sessions, downloads, audit regressions
pnpm --filter @wilm-ai/wilma-cli test      # CLI, MCP server, login page, two-step verification
pnpm -r lint                               # type checks (and the site's ESLint)
```

`MFA_STRICT=1 node packages/wilma-cli/test/mfa.mjs` makes the mock reject reused one-time codes (slower: it waits for fresh codes).

Parsers are also tested against anonymised copies of real Wilma pages in `packages/wilma-client/test/fixtures/real`. To refresh them after Wilma changes, save the pages from your own account and run `pnpm --filter @wilm-ai/wilma-client fixtures:anonymize <page> <fixture> …` (see the comment at the top of `scripts/anonymize-fixture.mjs`); read the result before committing it.

Bulletin links are only fetched from public internet addresses. Tests that serve "external" files from 127.0.0.1 set `WILMAI_ALLOW_PRIVATE_NETWORK=1`; nothing else should.

The CLI suite includes a six-process test for configuration edits and shared
sessions. It uses a temporary folder, including an expired Home lock. Home
also tests a sign-out that happens while it waits for the CLI to finish.

### Home

Build the CLI first so the development bridge tests use the current session
store. Home has its own dependencies (see [Home setup](apps/home/README.md)).

```bash
pnpm --filter @wilm-ai/wilma-cli build
cd apps/home
pnpm build
pnpm test:ai
pnpm test:release
cd src-tauri
cargo test --locked --lib
```

The account tests use fake Wilmas, IndexedDB and a fake keychain. They cover
linked account removal during sync, interrupted secret deletion, overlapping
message reads and the difference between an empty and an unavailable folder.
Keep destructive and failure scenarios on these fixtures.

## 2) Live tests (opt-in, your own Wilma account)

Run these locally only. No secrets are committed to the repo.

### Wilma client
1. Copy `packages/wilma-client/test/.env.example` to `packages/wilma-client/test/.env.local` and fill in your login.
2. Run:
   ```bash
   pnpm --filter @wilm-ai/wilma-client test:live
   ```

### Wilma CLI
1. Log in once with `wilma login` (saved to `~/.config/wilmai/config.json`, or `$XDG_CONFIG_HOME/wilmai/config.json`).
2. Run:
   ```bash
   pnpm --filter @wilm-ai/wilma-cli test:live
   ```
   Use another saved login with `WILMAI_CONFIG_PATH=/path/to/config.json`.

### Notes
- The tests assume at least one student on the account.
- For the CLI, `wilma students` must return at least one student. The run should need at most one login (commands continue the saved session).

## Private proxy

After building the Node client and CLI, run these checks with stable Rust, Python 3.10+, Docker Compose v2 and OpenSSL 3 or newer available.

```sh
cargo test --locked --manifest-path apps/proxy/Cargo.toml
pnpm --filter @wilm-ai/wilma-cli test:proxy
python3 apps/proxy/test-prerequisites.py
python3 apps/proxy/test-setup.py
```

The integration test runs the Rust relay and a fake Wilma HTTPS server on loopback with temporary certificates and credentials. It covers CLI login, MCP session reuse, rejected tokens and destinations, independent TLS verification, authentication timeouts, the eight-tunnel token limit, token isolation and secret redaction. Rust tests check per-IP bursts, cooldowns and expiration without sleeping.

The CLI test also checks rotation, revocation and migration of a single shared credential. The prerequisite test simulates Ubuntu package and service changes. The setup test checks both guided and unattended execution, JSON output, private credential files and repeat runs. It builds a temporary loopback-only Compose project. It uses real TLS and simulated Certbot and systemd calls to test issuance, renewal, hostname rejection and rollback. It never requests a public certificate.
