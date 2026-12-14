"""Offline update policy and failure-path tests. See test-rollback.py for systemd."""
from datetime import datetime, timezone
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import updates


OLD = updates.IMAGE + "a" * 64
NEW = updates.IMAGE + "b" * 64


def release(v, **extra):
    return dict({"tag_name": "proxy-v" + v, "draft": False, "prerelease": False, "body": "Uses " + NEW + ".",
                 "assets": [{"name": n, "state": "uploaded"} for n in ("SHA256SUMS", f"wilmai-proxy-{v}.tar.gz")]}, **extra)


class Updates(unittest.TestCase):
    def setUp(self):
        boot = patch("updates.boot_id", return_value="test-boot")
        boot.start()
        self.addCleanup(boot.stop)
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.u = u = updates.Updater.__new__(updates.Updater)
        u.root = u.data = Path(tmp.name)
        u.file = u.data / "state.json"
        u.unit = "test"
        u.current = OLD
        u.state = dict(timezone="Etc/UTC", window="00-24")
        u.live_version = Mock(return_value="0.3.1")
        u.stage = Mock()
        u.verify = Mock()
        u.install_timer = Mock()
        u.idle = Mock(return_value=True)
        u.tool = Mock()
        u.tool.COMPOSE = ["docker", "compose"]
        u.tool.registry.return_value = {"user": "digest"}
        u.probe = Mock()
        u.bind = "127.0.0.1"
        u.domain = "test.example.org"
        u.apply = Mock(side_effect=lambda ref: setattr(u, "current", ref))
        self.args = SimpleNamespace(command="updates", operation="tick", check=False, version=None)

    def test_release_filter_and_digest_validation(self):
        items = [release("1.2.3", draft=True), release("2.0.0", prerelease=True), release("2.0.1-rc1"),
                 release("1.0.0", assets=[]), release("0.3.12"), release("0.3.9"), release("1.0.0", tag_name="cli")]
        with patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(items).encode())):
            self.assertEqual(max(updates.releases()), (0, 3, 12))
        for bad in [NEW + "0", "latest", NEW + " " + OLD]:
            with patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps([release("0.3.2", body=bad)]).encode())):
                with self.assertRaises(RuntimeError):
                    updates.releases()

    @patch("updates.releases", return_value={(0,3,2): NEW, (0,4,0): OLD})
    @patch("updates.run", return_value="0.3.2")
    def test_patch_only_and_manual_rollback(self, run, releases):
        u = self.u
        u.execute(self.args)
        u.verify.assert_called_once_with(NEW, "0.3.2")
        u.stage.assert_called_once_with(NEW)
        self.assertEqual(u.state["previous"], [OLD])
        self.assertNotIn("pending", u.state)
        u.execute(SimpleNamespace(command="rollback"))
        self.assertEqual(u.current, OLD)
        self.assertEqual(u.state["blocked"], NEW)
        u.execute(self.args)
        self.assertEqual(u.verify.call_count, 1)

    @patch("updates.releases", return_value={(0,3,2): NEW})
    @patch("updates.run", return_value="0.3.2")
    def test_idle_gate_window_check_and_block(self, run, releases):
        u = self.u
        self.args.check = True
        u.update(self.args)
        self.args.check = False
        hour = (datetime.now(timezone.utc).hour + 10) % 24
        u.state["window"] = f"{hour}-{hour+1}"
        u.update(self.args)
        u.state.update(window="00-24", blocked=NEW)
        u.update(self.args)
        u.verify.assert_not_called()
        u.state.pop("blocked")
        u.idle.return_value = False
        u.update(self.args)
        u.apply.assert_not_called()
        self.assertNotIn("pending", u.state)

    @patch("updates.releases", return_value={(0,3,2): NEW})
    @patch("updates.run", return_value="0.3.2")
    def test_signature_and_stage_fail_closed(self, run, releases):
        for method in (self.u.verify, self.u.stage):
            self.u.state.pop("blocked", None)
            method.side_effect = RuntimeError("rejected")
            with self.assertRaises(RuntimeError):
                self.u.update(self.args)
            method.side_effect = None
            self.assertEqual(self.u.state["blocked"], NEW)
            self.u.apply.assert_not_called()

    @patch("updates.run", return_value="WILMAI_DIAGNOSTICS=1")
    def test_failed_probe_and_reboot_recovery(self, run):
        u = self.u
        u.probe.side_effect = RuntimeError("websocket")
        with self.assertRaisesRegex(RuntimeError, "websocket"):
            u.switch(NEW)
        self.assertEqual(u.current, OLD)
        self.assertNotIn("pending", u.state)
        u.state["pending"] = dict(boot="prior boot", old=OLD, new=NEW, label="probe")
        u.current = NEW
        u.recover()
        self.assertEqual(u.current, OLD)
        self.assertNotIn("pending", u.state)


    @patch("updates.shutil.which", return_value="/usr/bin/test")
    def test_schedule_and_timezone(self, which):
        u = self.u
        u.enable(SimpleNamespace(interval=6, timezone="Europe/Helsinki", window="03-05"))
        self.assertIn("03,09,15,21:00:00 Europe/Helsinki", u.install_timer.call_args.args[1])
        for invalid in ("03-03", "03-25", "05-03", "00-99"):
            with self.assertRaises(RuntimeError):
                u.enable(SimpleNamespace(interval=6, timezone="Etc/UTC", window=invalid))
        self.assertEqual(u.install_timer.call_count, 1)

    @patch("updates.releases", return_value={(0,4,0): NEW})
    @patch("updates.run", return_value="0.4.0")
    def test_manual_minor_only(self, run, releases):
        self.u.update(self.args)
        self.u.verify.assert_not_called()
        self.u.update(SimpleNamespace(command="update", check=False, version="0.4.0"))
        self.u.verify.assert_called_once_with(NEW, "0.4.0")

    @patch("updates.releases", return_value={(0,3,2): NEW})
    @patch("updates.run", return_value="0.3.2")
    def test_window_expires_during_stage(self, run, releases):
        self.u.in_window = Mock(side_effect=[True, False])
        self.u.update(self.args)
        self.u.stage.assert_called_once_with(NEW)
        self.u.apply.assert_not_called()


if __name__ == "__main__":
    unittest.main()
