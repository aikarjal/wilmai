"""Destructive integration fixture for an isolated loopback Compose project only.

Start with a signed index pinned and pulled, plus its local platform manifest
already pulled. Exercise two different Compose references to the same binary.
Never point this fixture at a real installation.
"""
import fcntl
import json
import os
from pathlib import Path
import runpy
import signal
import sys
import time
from types import SimpleNamespace

import updates

os.umask(0o077)
tool = SimpleNamespace(**runpy.run_path("proxyctl"))
u = updates.Updater(tool)
if (u.bind != "127.0.0.2" or u.domain != "check.example.org" or
        set(tool.registry()) != {"test"} or tool.DATA.is_symlink() or
        u.root.name != "trial" or not (u.root / ".rollback-fixture").is_file()):
    sys.exit("Refusing to run outside isolated test fixture.")
index = u.current
native = sys.argv[1]
assert native != index
assert updates.run("docker", "image", "inspect", "-f", "{{.RootFS.Layers}} {{.Config.Labels}}", native) == \
       updates.run("docker", "image", "inspect", "-f", "{{.RootFS.Layers}} {{.Config.Labels}}", index)
tokens = tool.REGISTRY.read_bytes()
u.verify(index, u.live_version())
u.stage(index)
u.apply(native)
tool.health(u.bind, u.domain)
original = u.container()


def fail(*args):
    assert u.current == index and u.container() != original
    raise RuntimeError("Simulated post-switch failure")


u.probe = fail
with (u.root / ".proxyctl.lock").open("a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        u.switch(index)
    except RuntimeError as error:
        assert str(error) == "Simulated post-switch failure"
    assert u.current == native and u.container() != original and tool.REGISTRY.read_bytes() == tokens
    assert u.state["blocked"] == index and "pending" not in u.state
    print("Synchronous rollback passed.", flush=True)

pid = os.fork()
if pid == 0:
    with (u.root / ".proxyctl.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        u.probe = lambda *a: os.kill(os.getpid(), signal.SIGKILL)
        u.switch(index)
    os._exit(1)
assert os.waitpid(pid, 0)[1] == signal.SIGKILL
assert tool.pinned_image() == index and json.loads(u.file.read_text())["pending"]["old"] == native
print("Updater killed after switch. Waiting for systemd.", flush=True)
for _ in range(50):
    time.sleep(5)
    state = json.loads(u.file.read_text())
    if not state.get("pending"):
        break
assert "pending" not in state and tool.pinned_image() == native
assert tool.REGISTRY.read_bytes() == tokens
assert updates.run("docker", "inspect", "-f", "{{.Config.Image}}", u.container()) == native
tool.health(u.bind, u.domain)
print("Independent rollback passed.", flush=True)
