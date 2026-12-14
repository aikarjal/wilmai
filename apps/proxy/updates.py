"""Opt-in, digest-only relay updates. Called under proxyctl's installation lock."""
import base64
import hashlib
import json
import os
import platform
import re
import secrets
import shutil
import signal
import socket
import ssl
import subprocess
import tempfile
import time
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = "aikarjal/wilmai"
IMAGE = "ghcr.io/" + REPO + "-proxy@sha256:"
REF = re.escape(IMAGE) + "[0-9a-f]{64}"
VERSION = r"(?:0|[1-9][0-9]{0,8})"
COSIGN = {
    "x86_64": ("amd64", "318a99ade4156a0c4113aa983b46c0a0830fa7896a096c63121ee47b610a94c6"),
    "aarch64": ("arm64", "bbb2ebc765f483cf9fac42da8763dddc2b55b350ee12ea0c44a520a6d6d52334"),
}


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1048576):
            h.update(chunk)
    return h.hexdigest()


def boot_id():
    return Path("/proc/sys/kernel/random/boot_id").read_text().strip()


def version(value):
    require(re.fullmatch(rf"{VERSION}\.{VERSION}\.{VERSION}", value), "Expected stable X.Y.Z.")
    return tuple(map(int, value.split(".")))


def releases():
    # Ignore drafts, release candidates and partial/failed publications.
    found = {}
    for page in range(1, 6):
        url = f"https://api.github.com/repos/{REPO}/releases?per_page=100&page={page}"
        with urllib.request.urlopen(url, timeout=15) as response:
            items = json.loads(response.read(8_000_000))
        for item in items:
            tag = item["tag_name"]
            if item["draft"] or item["prerelease"] or not re.fullmatch(r"proxy-v[0-9]+\.[0-9]+\.[0-9]+", tag):
                continue
            v = tag[7:]
            assets = {a["name"] for a in item["assets"] if a["state"] == "uploaded"}
            if not {"SHA256SUMS", f"wilmai-proxy-{v}.tar.gz"} <= assets:
                continue
            refs = re.findall(REF + r"\b", item["body"] or "")
            require(len(refs) == 1, f"Missing or ambiguous release digest for {v}.")
            found[version(v)] = refs[0]
        if len(items) < 100:
            break
    require(found, "No published proxy releases found.")
    return found


def run(*cmd, timeout=40):
    return subprocess.run(cmd, check=True, stdout=subprocess.PIPE, text=True, timeout=timeout).stdout.strip()


def atomic(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w") as f:
        try:
            f.write(value)
            f.flush()
            os.fsync(f.fileno())
            os.replace(f.name, path)
            fd = os.open(path.parent, os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        finally:
            Path(f.name).unlink(missing_ok=True)


def check_ws(bind, domain, port, cert, token):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.load_verify_locations(cafile=str(cert))
    ctx.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    key = base64.b64encode(os.urandom(16)).decode()
    expected = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest())
    with socket.create_connection((bind, port), timeout=4) as raw, \
            ctx.wrap_socket(raw, server_hostname=domain) as conn, conn.makefile("rb") as stream:
        conn.sendall((f"GET /v1/ws-check HTTP/1.1\r\nHost: {domain}\r\nUpgrade: websocket\r\n"
                      f"Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {key}\r\n"
                      f"X-Wilma-Proxy-Token: {token}\r\n\r\n").encode())
        require(stream.readline(256).startswith(b"HTTP/1.1 101 "), "WebSocket upgrade failed.")
        headers = {}
        for _ in range(32):
            line = stream.readline(2048)
            if line == b"\r\n":
                break
            name, value = line.split(b":", 1)
            headers[name.lower()] = value.strip()
        require(headers.get(b"sec-websocket-accept") == expected, "Invalid WebSocket accept.")
        mask = os.urandom(4)
        conn.sendall(b"\x81\x84" + mask + bytes(a ^ b for a, b in zip(mask, b"ping")))
        require(stream.read(6) == b"\x81\x04pong", "No diagnostic pong.")


class Updater:
    def __init__(self, tool):
        self.tool = tool
        self.root = tool.ROOT
        self.compose = self.root / "compose.yaml"
        self.data = self.root / ".updates"
        self.data.mkdir(mode=0o700, exist_ok=True)
        require(not self.data.is_symlink() and self.data.stat().st_uid == 0 and
                not self.data.stat().st_mode & 0o077, "Unsafe update directory.")
        self.file = self.data / "state.json"
        self.state = json.loads(self.file.read_text()) if self.file.exists() else {}
        self.unit = "wilmai-" + hashlib.sha256(str(self.root).encode()).hexdigest()[:12]
        self.cfg = tool.config()
        self.domain = self.cfg.get("WILMAI_PROXY_HOST")
        self.bind = self.cfg["WILMAI_BIND_IP"]
        self.cosign = self.data / "cosign"
        self.current = tool.pinned_image()
        require(self.current and self.domain, "Use a digest-pinned installer with a TLS hostname.")

    def record(self, action):
        item = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) + " " + action
        self.state["history"] = (self.state.get("history", []) + [item])[-20:]
        atomic(self.file, json.dumps(self.state, indent=2))
        print(item, flush=True)

    def verify(self, ref, v):
        require(re.fullmatch(REF, ref), "Invalid image digest.")
        version(v)
        require(platform.machine() in COSIGN, "Only Linux AMD64 and ARM64 are supported.")
        if not self.cosign.exists():
            arch, digest = COSIGN[platform.machine()]
            url = f"https://github.com/sigstore/cosign/releases/download/v3.1.6/cosign-linux-{arch}"
            with tempfile.NamedTemporaryFile(dir=self.data) as f, urllib.request.urlopen(url, timeout=60) as src:
                h = hashlib.sha256()
                while chunk := src.read(1048576):
                    h.update(chunk)
                    f.write(chunk)
                f.flush()
                require(h.hexdigest() == digest, "Cosign checksum mismatch.")
                os.chmod(f.name, 0o700)
                os.link(f.name, self.cosign)
        require(file_hash(self.cosign) == COSIGN[platform.machine()][1],
                "Installed verifier checksum mismatch.")
        run(str(self.cosign), "verify", "--certificate-identity",
            f"https://github.com/{REPO}/.github/workflows/release-proxy.yml@refs/tags/proxy-v{v}",
            "--certificate-oidc-issuer", "https://token.actions.githubusercontent.com", ref, timeout=100)

    def install_timer(self, kind, calendar):
        require(re.fullmatch(r"/[A-Za-z0-9._/-]+", str(self.root)), "Use a simple absolute installation path.")
        base = Path("/etc/systemd/system") / (self.unit + "-" + kind)
        service = f"""[Unit]
Description=WilmAI proxy {kind}
After=docker.service network-online.target
Wants=docker.service network-online.target
[Service]
Type=oneshot
UMask=0077
TimeoutStartSec=10min
ExecStart={self.root}/proxyctl updates {kind}
"""
        timer = f"""[Unit]
Description=WilmAI proxy {kind} timer
[Timer]
{calendar}
AccuracySec=1s
[Install]
WantedBy=timers.target
"""
        for suffix, body in [(".service", service), (".timer", timer)]:
            p = base.with_suffix(suffix)
            if not p.exists() or p.read_text() != body:
                atomic(p, body)
                p.chmod(0o644)
        run("systemctl", "daemon-reload")
        run("systemctl", "enable", base.name + ".timer")
        run("systemctl", "restart", base.name + ".timer")
        run("systemctl", "is-active", base.name + ".timer")

    def enable(self, args):
        start, end = args.window.split("-")
        require(re.fullmatch(r"[0-9]{2}-[0-9]{2}", args.window) and 0 <= int(start) < int(end) <= 24,
                "Use a same-day HH-HH window.")
        require(re.fullmatch(r"[a-zA-Z0-9_+/-]+", args.timezone), "Invalid timezone.")
        ZoneInfo(args.timezone)
        require(shutil.which("nsenter") and shutil.which("ss"), "Install util-linux and iproute2 first.")
        self.verify(self.current, self.live_version())
        self.state.update(window=args.window, timezone=args.timezone, interval=args.interval)
        self.record("Configured automatic patch checks")
        hours = range(int(start) % args.interval, 24, args.interval)
        spec = ",".join(f"{h:02d}" for h in hours)
        self.install_timer("tick", f"OnCalendar=*-*-* {spec}:00:00 {args.timezone}\nRandomizedDelaySec=15min\nPersistent=true")
        self.record("Enabled " + self.unit + "-tick.timer")

    def container(self):
        return run(*self.tool.COMPOSE, "ps", "-q", "proxy")

    def live_version(self):
        cid = self.container()
        value = run("docker", "inspect", "-f", '{{.Config.Image}} {{index .Config.Labels "org.opencontainers.image.version"}}', cid)
        ref, v = value.split()
        require(ref == self.current, "Running image differs from the Compose pin.")
        version(v)
        return v

    def idle(self):
        pid = run("docker", "inspect", "-f", "{{.State.Pid}}", self.container())
        require(int(pid) > 1, "Relay is not running.")
        return not run("nsenter", "-t", pid, "-n", "ss", "-Htn", "state", "established", "( sport = :8443 )")

    def stage(self, ref):
        # No client tokens or production port in the candidate.
        name = self.unit + "-candidate-" + secrets.token_hex(5)
        cfg = self.cfg
        with tempfile.TemporaryDirectory(dir=self.data) as tmp:
            token = secrets.token_hex(32)
            path = Path(tmp) / "tokens"
            path.write_text("test " + hashlib.sha256(token.encode()).hexdigest() + "\n")
            os.chown(path, 0, 65532)
            path.chmod(0o440)
            try:
                run("docker", "run", "--pull=never", "--rm", "-d", "--name", name,
                    "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit=64",
                    "--publish", "127.0.0.1::8443", "-e", "WILMAI_DIAGNOSTICS=1",
                    "-e", "WILMAI_TENANT_HOST=" + cfg["WILMAI_TENANT_HOST"],
                    "-v", f"{path}:/app/secrets/tokens:ro",
                    "-v", f"{self.tool.CERT}:/app/secrets/fullchain.pem:ro",
                    "-v", f"{self.tool.KEY}:/app/secrets/privkey.pem:ro", ref)
                addr = run("docker", "port", name, "8443/tcp")
                require(addr.startswith("127.0.0.1:"), "Candidate must be local.")
                port = int(addr.split(":")[1])
                self.probe("127.0.0.1", port, token, True)
            finally:
                subprocess.run(["docker", "rm", "-f", name], timeout=20, stdout=subprocess.DEVNULL, check=True)

    def probe(self, bind, port, token, diagnostics):
        self.tool.health(bind, self.domain, port)
        self.tool.health(bind, self.domain, port, probe=token)
        if diagnostics:
            check_ws(bind, self.domain, port, self.tool.CERT, token)
        print("TLS, CONNECT authentication and allowlist passed" + (", WebSocket pong received" if diagnostics else ""))

    def apply(self, ref):
        require(re.fullmatch(REF, ref), "Invalid image pin.")
        text = self.compose.read_text()
        old = self.tool.pinned_image()
        require(old and text.count(old) == 1, "Ambiguous Compose image.")
        if old != ref:
            atomic(self.compose, text.replace(old, ref))
        run(*self.tool.COMPOSE, "up", "-d", "--pull", "never", "--no-build", "--timeout", "2", "proxy")
        require(run("docker", "inspect", "-f", "{{.Config.Image}}", self.container()) == ref, "Image mismatch.")
        self.current = ref

    def cleanup(self, pending):
        records = self.tool.registry()
        if pending["label"] in records:
            del records[pending["label"]]
            self.tool.save(records)

    def restore(self):
        pending = self.state["pending"]
        self.cleanup(pending)
        self.apply(pending["old"])
        self.tool.health(self.bind, self.domain)
        self.state["blocked"] = pending["new"]
        del self.state["pending"]
        self.record("Restored " + self.current)

    def recover(self):
        p = self.state.get("pending")
        if p and (p["boot"] != boot_id() or time.monotonic() >= p["deadline"]):
            self.restore()

    def switch(self, ref, rollback=False):
        # Do not enter the transaction unless the old image is available offline.
        run("docker", "image", "inspect", "-f", "{{.Id}}", self.current)
        if not self.idle():
            self.record("Active connections, deferred")
            return
        self.install_timer("recover", "OnBootSec=15s\nOnUnitInactiveSec=15s")
        old = self.current
        label = "update-" + secrets.token_hex(10)
        records = self.tool.registry()
        require(label not in records, "Probe label collision.")
        self.state["pending"] = dict(old=old, new=ref, label=label, deadline=time.monotonic()+180,
                                     boot=boot_id())
        self.record("Switching to " + ref)
        # Release the process lock even if a Docker operation hangs. The independent
        # systemd recovery job will find the durable marker after a kill or reboot.
        signal.alarm(165)
        try:
            self.apply(ref)
            token = secrets.token_hex(32)
            self.tool.save({**records, label: hashlib.sha256(token.encode()).hexdigest()})
            diag = run("docker", "inspect", "-f", "{{range .Config.Env}}{{println .}}{{end}}", self.container())
            self.probe(self.bind, 443, token, "WILMAI_DIAGNOSTICS=1" in diag.splitlines())
            self.cleanup(self.state["pending"])
            history = self.state.get("previous", [])
            self.state["previous"] = ([v for v in history if v != ref] if rollback else
                                      [old] + [v for v in history if v not in (ref, old)])[:2]
            self.state["blocked"] = old if rollback else None
            del self.state["pending"]
            self.record(("Rolled back to " if rollback else "Activated ") + ref)
        except BaseException:
            signal.alarm(0)
            self.state = json.loads(self.file.read_text())
            if self.state.get("pending"):
                self.restore()
            raise
        finally:
            signal.alarm(0)

    def in_window(self):
        start, end = map(int, self.state["window"].split("-"))
        return start <= datetime.now(ZoneInfo(self.state["timezone"])).hour < end

    def update(self, args):
        current = version(self.live_version())
        options = releases()
        newer = sorted(v for v in options if v > current)
        target = version(args.version) if args.version else max((v for v in newer if v[:2] == current[:2]), default=None)
        self.record("Checked releases. " + ("Newest " + ".".join(map(str, newer[-1])) if newer else "Up to date"))
        if not target:
            if newer:
                print("New release line requires explicit update --version X.Y.Z.")
            return
        require(target in options and target > current, "Choose a newer published stable release.")
        ref = options[target]
        v = ".".join(map(str, target))
        print("Candidate", v, ref)
        if args.check:
            return
        automatic = args.command == "updates"
        if automatic and (not self.in_window() or ref == self.state.get("blocked")):
            return
        try:
            self.verify(ref, v)
            run("docker", "pull", ref, timeout=120)
            require(run("docker", "image", "inspect", "-f", '{{index .Config.Labels "org.opencontainers.image.version"}}', ref) == v,
                    "Unexpected release label.")
            self.stage(ref)
        except BaseException:
            self.state["blocked"] = ref
            self.record("Candidate failed " + ref)
            raise
        if automatic and not self.in_window():
            self.record("Window closed during staging, deferred")
            return
        self.switch(ref)

    def execute(self, args):
        action = args.operation if args.command == "updates" else args.command
        timer = self.unit + "-tick.timer"
        if action == "recover":
            self.recover()
            if "pending" not in self.state:
                run("systemctl", "disable", "--now", self.unit + "-recover.timer")
            return
        if action == "status":
            print("Pinned", self.current)
            print("Automatic checks", timer, "active" if subprocess.call(
                ["systemctl", "is-active", "--quiet", timer]) == 0 else "inactive")
            print(json.dumps(self.state, indent=2))
            return
        if action == "disable":
            if (Path("/etc/systemd/system") / timer).exists():
                run("systemctl", "disable", "--now", timer)
            self.record("Automatic updates disabled")
            return
        if self.state.get("pending"):
            require(action == "rollback", "Pending rollback. Run rollback or wait for recovery.")
            self.restore()
        elif action == "enable":
            self.enable(args)
        elif action == "rollback":
            previous = self.state.get("previous", [])
            require(previous, "No earlier version recorded.")
            self.live_version()
            run("docker", "image", "inspect", "-f", "{{.Id}}", previous[0])
            self.switch(previous[0], rollback=True)
        elif action == "test":
            self.verify(self.current, self.live_version())
            self.stage(self.current)
        else:
            self.update(args)
