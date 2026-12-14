"""Loopback smoke test. Real Compose, TLS and relay, simulated systemd and ACME."""
from contextlib import redirect_stdout, redirect_stderr
from io import StringIO
import json
import sys
import hashlib
import prerequisites
import os
from pathlib import Path
import runpy
import shutil
import socket
import subprocess
import tempfile
from unittest.mock import patch

bundle = "--bundle" in sys.argv
source = Path(sys.argv[sys.argv.index("--bundle") + 1]).resolve() if bundle else Path(__file__).resolve().parent
domain = "relay.example.org"
real_run = subprocess.run


def services(command, **kwargs):
    if bundle and command[0] == "docker":
        assert "build" not in command and "--build" not in command
    if command[0] == "certbot":
        if "--non-interactive" in sys.argv:
            assert "--non-interactive" in command and "--agree-tos" in command
            assert command[command.index("--email") + 1] == "admin@example.org"
            assert kwargs["stdin"] == subprocess.DEVNULL and kwargs["stdout"] == 2
        assert command[1:3] == ["certonly", "--standalone"]
        assert command[command.index("-d") + 1] == domain
        return subprocess.CompletedProcess(command, 0)
    if command[0] == "systemctl":
        assert command[-1] == "certbot.timer"
        return subprocess.CompletedProcess(command, 0)
    return real_run(command, **kwargs)


def issue(name, days=1):
    real_run(["openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048",
              "-days", str(days), "-subj", "/CN=" + name, "-addext", "subjectAltName=DNS:" + name,
              "-out", lineage / "fullchain.pem", "-keyout", lineage / "privkey.pem"],
             check=True, stderr=subprocess.DEVNULL)


with tempfile.TemporaryDirectory(prefix="wilmai-setup-") as tmp:
    root = Path(tmp)
    for name in ("proxyctl", "prerequisites.py", "updates.py"):
        shutil.copy(source / name, root)
    if not bundle:
        for name in ("Dockerfile", ".dockerignore", "Cargo.toml", "Cargo.lock"):
            shutil.copy(source / name, root)
        shutil.copytree(source / "src", root / "src")
    # Use a unique project, unprivileged port and test user's file permissions.
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    compose = (source / "compose.yaml").read_text().replace(":443:8443", f":{port}:8443")
    compose = compose.replace("  proxy:", f'  proxy:\n    user: "{os.getuid()}:{os.getgid()}"')
    (root / "compose.yaml").write_text(compose)
    tool = runpy.run_path(str(root / "proxyctl"))
    assert bool(tool["pinned_image"]()) == bundle
    glob = tool["setup"].__globals__
    lineage = root / "le/live" / domain
    lineage.mkdir(parents=True)
    data = root / "secrets"
    data.mkdir()
    glob.update(LE=root / "le", check_install_path=lambda: None, prepare_data=lambda: None,
                health=lambda bind, host, **kwargs: tool["health"](bind, host, port, **kwargs))
    os.environ["COMPOSE_PROJECT_NAME"] = f"wilmai-setup-{os.getpid()}"
    for key in ("WILMAI_BIND_IP", "WILMAI_TENANT_HOST", "COMPOSE_FILE"):
        os.environ.pop(key, None)
    issue(domain)
    def launch(argv, answers=()):
        out, err = StringIO(), StringIO()
        with patch("builtins.input", side_effect=answers), patch.dict(glob, require_root=lambda: None), \
             patch("sys.argv", ["proxyctl", *argv]), patch("subprocess.run", services), \
             patch.object(prerequisites, "check_network"), patch.object(prerequisites, "pending", return_value=([], [])), \
             redirect_stdout(out), redirect_stderr(err):
            tool["main"]()
        return out.getvalue(), err.getvalue()

    try:
        answers = ["fixture.inschool.fi", domain, "", "yes", "muse instinct", "no"]
        output, _ = launch([], answers)
        assert output.count("WILMAI_PROXY_TOKEN=") == 2
        assert output.count("# WILMAI_TENANT_HOST=fixture.inschool.fi") == 2
        assert set(tool["registry"]()) == {"muse", "instinct"}
        assert not (data / "token").exists()
        before = (data / "tokens").read_bytes()
        first = (data / "fullchain.pem").read_bytes()
        hook = root / "le/renewal-hooks/deploy" / ("wilmai-" + domain)
        assert os.access(hook, os.X_OK) and "renew-hook" in hook.read_text()
        if not bundle:
            launch(["update"])
        assert (data / "tokens").read_bytes() == before
        try:
            launch(["doctor"])
            raise AssertionError("Expected certificate expiration warning")
        except SystemExit as error:
            assert "seven days" in str(error)
        issue(domain, 30)
        os.environ["RENEWED_LINEAGE"] = str(lineage.parent / "other.example.org")
        tool["renew"]()
        assert (data / "fullchain.pem").read_bytes() == first
        os.environ["RENEWED_LINEAGE"] = str(lineage)
        with patch.dict(glob, health=lambda *_: (_ for _ in ()).throw(RuntimeError("bad health"))):
            try:
                tool["renew"]()
                raise AssertionError("Expected rollback")
            except RuntimeError as err:
                assert str(err) == "bad health"
        assert (data / "fullchain.pem").read_bytes() == first
        tool["health"]("127.0.0.1", None, port)
        tool["renew"]()
        assert "Local checks passed" in launch(["doctor"])[0]
        second = (data / "fullchain.pem").read_bytes()
        assert second != first and second == (lineage / "fullchain.pem").read_bytes()
        with tempfile.TemporaryDirectory() as output_dir:
            credentials = Path(output_dir) / "agents"
            args = ["setup", "--non-interactive", "--tenant", "fixture.inschool.fi",
                    "--domain", domain, "--email", "admin@example.org", "--agree-tos",
                    "--agent", "muse", "--agent", "calendar", "--credentials-dir", str(credentials)]
            result, log = launch(args)
            summary = json.loads(result)
            assert summary["created"] == ["calendar"]
            assert not (credentials / "muse.env").exists()
            path = credentials / "calendar.env"
            assert path.stat().st_mode & 0o777 == 0o600
            contents = path.read_text()
            assert contents.startswith("WILMAI_PROXY=https://relay.example.org\n")
            assert "# WILMAI_TENANT_HOST=fixture.inschool.fi" in contents
            value = contents.split("WILMAI_PROXY_TOKEN=")[1].strip()
            assert value not in result + log
            assert hashlib.sha256(value.encode()).hexdigest() == tool["registry"]()["calendar"]
            before = (data / "tokens").read_bytes()
            result, log = launch(args)
            assert json.loads(result)["created"] == []
            assert path.read_text() == contents
            assert before == (data / "tokens").read_bytes()
        with tempfile.TemporaryDirectory() as output_dir:
            directory = Path(output_dir) / "agents"
            result, log = launch(["setup", "--non-interactive", "--tenant", "directory",
                "--domain", domain, "--email", "admin@example.org", "--agree-tos",
                "--agent", "home", "--credentials-dir", str(directory)])
            assert json.loads(result)["tenant"] == "directory"
            assert "# WILMAI_TENANT_HOST=directory" in (directory / "home.env").read_text()
            before = (data / "tokens").read_bytes()
        issue("wrong.example.org")
        try:
            tool["renew"]()
            raise AssertionError("Expected hostname mismatch")
        except SystemExit as error:
            assert "does not cover" in str(error)
        assert (data / "fullchain.pem").read_bytes() == second
        assert (data / "tokens").read_bytes() == before
        issue(domain)
        manual, _ = launch(["setup", "--non-interactive", "--tenant", "fixture.inschool.fi",
                            "--fullchain", str(lineage / "fullchain.pem"), "--key", str(lineage / "privkey.pem")])
        assert json.loads(manual)["tls"] == "manual"
        assert before == (data / "tokens").read_bytes()
        print("Guided and unattended setup, retry, renewal, rollback and token preservation passed.")
    finally:
        real_run(tool["COMPOSE"] + ["down", "--rmi", "local"], check=True)
