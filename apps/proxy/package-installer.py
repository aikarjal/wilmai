"""Create the small, digest-pinned installer attached to a proxy release."""
import argparse
import gzip
import hashlib
import io
from pathlib import Path
import re
import tarfile

ROOT = Path(__file__).resolve().parent


def package(digest, dest):
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", digest):
        raise ValueError("Supply the published multi-platform index digest")
    version = re.search(r'^version = "([0-9]+\.[0-9]+\.[0-9]+)"$', (ROOT / "Cargo.toml").read_text(), re.M)[1]
    image = f"ghcr.io/aikarjal/wilmai-proxy@{digest}"
    compose = (ROOT / "compose.yaml").read_text()
    if compose.count("    build: .\n") != 1:
        raise ValueError("Check the Compose template")
    compose = compose.replace("    build: .\n", f"    image: {image}\n")
    dest.mkdir(parents=True, exist_ok=True)
    asset = dest / f"wilmai-proxy-{version}.tar.gz"
    # Explicit file allowlist. Never include operator settings, secrets or build output.
    files = {"compose.yaml": compose.encode()}
    for name in ("proxyctl", "prerequisites.py", "updates.py", "setup.sh"):
        files[name] = (ROOT / name).read_bytes()
    with gzip.GzipFile(str(asset), "wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in files.items():
            entry = tarfile.TarInfo(f"wilmai-proxy/{name}")
            entry.mode = 0o755 if name in ("proxyctl", "setup.sh") else 0o644
            entry.size = len(data)
            archive.addfile(entry, io.BytesIO(data))
    checksum = hashlib.sha256(asset.read_bytes()).hexdigest()
    (dest / "SHA256SUMS").write_text(f"{checksum}  {asset.name}\n")
    print(f"{asset.name} uses {image}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("digest")
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    package(args.digest, args.destination)
