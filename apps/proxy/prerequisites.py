"""Host checks for the private relay installer. Only Ubuntu installs packages."""
import platform
import shutil
import socket
import subprocess
import os


def check_network(bind, domain, existing):
    # Local checks only. External reachability is checked by the ACME server.
    with socket.socket() as sock:
        try:
            sock.bind((bind, 0 if existing else 443))
        except OSError as error:
            raise SystemExit(f"Cannot bind {bind} for HTTPS. {error}") from error
    if domain:
        try:
            socket.getaddrinfo(domain, 80, type=socket.SOCK_STREAM)
        except socket.gaierror as error:
            raise SystemExit(f"Set up DNS for {domain} before requesting HTTPS.") from error
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("", 80))
            except OSError as error:
                raise SystemExit("Certbot standalone needs TCP 80 free. Supply existing PEMs instead.") from error


def ready(*command):
    return bool(shutil.which(command[0])) and subprocess.run(
        list(command), stdin=subprocess.DEVNULL, capture_output=True).returncode == 0


def pending(automatic_tls, build=True):
    packages, services = [], []
    if not shutil.which("openssl"):
        packages.append("openssl")
    if not shutil.which("docker"):
        packages.append("docker.io")
    if not ready("docker", "compose", "version"):
        packages.append("docker-compose-v2")
    if build and not ready("docker", "buildx", "version"):
        packages.append("docker-buildx")
    if not ready("docker", "info"):
        services.append("docker.service")
    if automatic_tls:
        if not shutil.which("certbot"):
            packages.append("certbot")
        if not all(ready("systemctl", check, "certbot.timer") for check in ("is-active", "is-enabled")):
            services.append("certbot.timer")
    return packages, services


def prepare(automatic_tls, install, interactive, run, build=True):
    packages, services = pending(automatic_tls, build)
    if not packages and not services:
        return
    summary = f"Packages to install: {', '.join(packages) or 'none'}. Services to enable and start: {', '.join(services) or 'none'}."
    if interactive and not install:
        print(summary)
        install = input("Install missing prerequisites and start these services? [y/N] ").strip().lower() in ("y", "yes")
    if not install:
        raise SystemExit(f"{summary} Rerun with --install-deps or prepare the host first.")
    release = platform.freedesktop_os_release()
    if release.get("ID") != "ubuntu" or release.get("VERSION_ID") not in ("24.04", "26.04"):
        raise SystemExit(f"Automatic installation supports Ubuntu 24.04 and 26.04. {summary}")
    if not shutil.which("systemctl"):
        raise SystemExit("A systemd host is required for automatic installation.")
    if packages:
        env = dict(os.environ, DEBIAN_FRONTEND="noninteractive")
        run(["apt-get", "update"], env=env)
        run(["apt-get", "install", "-y", "--no-remove", "--no-install-recommends", *packages], env=env)
    if services:
        run(["systemctl", "enable", "--now", *services])
    packages, services = pending(automatic_tls, build)
    if packages or services:
        raise SystemExit("Prerequisite checks still failing. Check " + ", ".join(packages + services))
