"""Simulate an Ubuntu host without changing packages or starting services."""
from unittest import TestCase, main
from unittest.mock import Mock, patch
from pathlib import Path
import argparse
import runpy
import tempfile

import prerequisites as deps


class HostChecks(TestCase):
    def test_release_bundle(self):
        import subprocess
        import tarfile
        import sys
        directory = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as tmp:
            digest = "sha256:" + "d" * 64
            command = [sys.executable, str(directory / "package-installer.py"), digest, tmp]
            subprocess.run(command, check=True)
            package = next(Path(tmp).glob("*.tar.gz"))
            first = package.read_bytes()
            subprocess.run(command, check=True)
            self.assertEqual(package.read_bytes(), first)
            with tarfile.open(package) as archive:
                self.assertEqual(set(archive.getnames()), {"wilmai-proxy/" + name for name in
                    ("compose.yaml", "proxyctl", "setup.sh", "prerequisites.py", "updates.py")})
                compose = archive.extractfile("wilmai-proxy/compose.yaml").read().decode()
                self.assertIn("image: ghcr.io/aikarjal/wilmai-proxy@" + digest, compose)
                self.assertNotIn("build:", compose)
                self.assertTrue(archive.getmember("wilmai-proxy/proxyctl").mode & 0o100)
            command[2] = "latest"
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
        with patch("shutil.which", return_value=None):
            self.assertNotIn("docker-buildx", deps.pending(True, build=False)[0])

    def test_existing_dependencies(self):
        with patch.object(deps, "ready", return_value=True), patch("shutil.which", return_value="/usr/bin/tool"):
            deps.prepare(True, False, False, self.fail)

    def test_ubuntu_packages_and_services(self):
        release = {"ID": "ubuntu", "VERSION_ID": "26.04"}
        for managed in (True, False):
            with patch("shutil.which", return_value=None):
                missing = deps.pending(managed)
            self.assertEqual("certbot" in missing[0], managed)
            self.assertEqual("certbot.timer" in missing[1], managed)
            for guided in (True, False):
                run = Mock()
                with patch.object(deps, "pending", side_effect=[missing, ([], [])]), \
                     patch("platform.freedesktop_os_release", return_value=release), \
                     patch("shutil.which", return_value="/usr/bin/systemctl"), \
                     patch("builtins.input", return_value="yes") as prompt:
                    deps.prepare(managed, not guided, guided, run)
                self.assertEqual(prompt.call_count, int(guided))
                update, install, enable = run.call_args_list
                self.assertEqual(update.args[0], ["apt-get", "update"])
                self.assertIn("--no-remove", install.args[0])
                self.assertIn("docker-compose-v2", install.args[0])
                self.assertEqual(install.kwargs["env"]["DEBIAN_FRONTEND"], "noninteractive")
                self.assertEqual(enable.args[0], ["systemctl", "enable", "--now", *missing[1]])

    def test_requires_opt_in_and_supported_host(self):
        with patch.object(deps, "pending", return_value=(["docker.io"], [])), \
             patch("platform.freedesktop_os_release", return_value={"ID": "other"}), \
             patch("builtins.input", side_effect=AssertionError):
            for install in (False, True):
                with self.assertRaises(SystemExit):
                    deps.prepare(False, install, False, self.fail)

    def test_reject_incomplete_automation_before_install(self):
        tool = runpy.run_path(str(Path(__file__).with_name("proxyctl")))
        parser = argparse.ArgumentParser()
        tool["setup_options"](parser)
        valid = ["--non-interactive", "--tenant", "fixture.inschool.fi", "--domain", "relay.example.org"]
        with patch.dict(tool["setup"].__globals__, require_root=lambda: None, config=lambda: {}), \
             patch.object(deps, "prepare", side_effect=AssertionError), patch("builtins.input", side_effect=AssertionError):
            for options, message in [([], "--agree-tos"), (["--agent", "muse"], "--credentials-dir"),
                                     (["--agent", "../bad"], "unique"), (["--key", "/tmp/file"], "both")]:
                with self.assertRaisesRegex(SystemExit, message):
                    tool["setup"](parser.parse_args(valid + options))

    def test_protect_existing_files(self):
        tool = runpy.run_path(str(Path(__file__).with_name("proxyctl")))
        with tempfile.TemporaryDirectory() as where:
            target = Path(where) / "muse.env"
            target.write_text("existing")
            with self.assertRaisesRegex(SystemExit, "overwrite"):
                tool["check_output_dir"](target.parent, ["muse"])
            self.assertEqual(target.read_text(), "existing")


if __name__ == "__main__":
    main()
