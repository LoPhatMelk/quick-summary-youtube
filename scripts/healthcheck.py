#!/usr/bin/env python3
"""Check the Chrome Web Store release using Quick Summary's existing browser tests."""
import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import signal
import subprocess
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = Path.home() / ".local/share/quick-summary-youtube"
HEALTH = RUNTIME / "health"
ARCHIVES = ROOT / "dist/releases"
STORE_URL = "https://chromewebstore.google.com/detail/quick-summary-for-youtube/mfifjdicmdehoimpjccnmjmcekakbbmd?hl=en"


class StoreText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hidden = 0
        self.words = []

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.hidden:
            self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden and data.strip():
            self.words.append(data.strip())


def public_version():
    request = Request(STORE_URL, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
        "Cache-Control": "no-cache",
    })
    with urlopen(request, timeout=20) as response:
        if "/empty-title/" in response.geturl():
            raise RuntimeError("Chrome Web Store returned an unavailable listing")
        doc = StoreText()
        doc.feed(response.read().decode("utf-8"))
    if "Quick Summary for YouTube" not in doc.words or "Add to Chrome" not in doc.words:
        raise RuntimeError("Cannot verify the public listing and installation control")
    version = doc.words[doc.words.index("Version") + 1]
    if not re.fullmatch(r"\d+(?:\.\d+){1,3}", version):
        raise RuntimeError("Cannot read the public extension version")
    return version


def package_version(path):
    with zipfile.ZipFile(path) as archive:
        return json.loads(archive.read("manifest.json"))["version"]


def release_folder(version):
    package = ARCHIVES / ("Quick Summary " + version + ".zip")
    expected_hash = package.with_suffix(".sha256").read_text().split()[0]
    with package.open("rb") as stream:
        actual_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    if actual_hash != expected_hash or package_version(package) != version:
        raise RuntimeError("Archived package integrity check failed: " + version)
    destination = HEALTH / "packages" / (version + "-" + actual_hash[:12]) / "extension"
    with zipfile.ZipFile(package) as archive:
        if archive.testzip():
            raise RuntimeError("Archived release is corrupt")
        for name in archive.namelist():
            if Path(name).is_absolute() or ".." in Path(name).parts:
                raise RuntimeError("Invalid package entry")
        if not destination.exists():
            destination.mkdir(parents=True)
            archive.extractall(destination)
        for name in archive.namelist():
            if archive.read(name) != (destination / name).read_bytes():
                raise RuntimeError("Extracted release differs from its archived package")
    return destination, actual_hash


def execute_test(script, arguments, profile, seconds, remove_extension=False):
    environment = dict(
        os.environ,
        QUICK_SUMMARY_TEST_PROFILE=profile,
        QUICK_SUMMARY_CDP_TIMEOUT_MS="90000",
    )
    if remove_extension:
        environment["QUICK_SUMMARY_REMOVE_TEST_EXTENSION"] = "1"
    command = ["/usr/bin/node", str(ROOT / "tests" / script), *map(str, arguments)]
    with tempfile.TemporaryFile(mode="w+b") as log:
        process = subprocess.Popen(
            command, cwd=ROOT, env=environment,
            stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            result = process.wait(timeout=seconds)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
            result = 124
        log.seek(0)
        output = log.read().decode("utf-8", "replace")
    if result == 124:
        output += f"\nThe test exceeded its {seconds}-second timeout."
    return result == 0, output.strip()


def upstream_sign_in_challenge(name, output, profile):
    if name == "Live recap" and "YouTube couldn" in output:
        video = "jNQXAC9IVRw"
    elif name == "Regular thumbnails":
        match = re.search(r"thumbnail ([\w-]{11}) should play", output)
        if not match:
            return None
        video = match.group(1)
    else:
        return None

    # Probe the same fixture and signed-out Chrome profile only after a failed test.
    # An explicit YouTube sign-in challenge is an upstream condition.
    passed, diagnostic = execute_test("check-youtube-access.mjs", [video], profile, 45)
    if not passed:
        return None
    try:
        result = json.loads(diagnostic.splitlines()[-1])
    except (ValueError, IndexError):
        return None
    if (result.get("video") == video and result.get("status") == "LOGIN_REQUIRED"
            and "not a bot" in (result.get("reason") or "").lower()):
        return result
    return None


def check_test(name, script, arguments, profile, timeout, remove_extension=False):
    for attempt in (1, 2):
        passed, output = execute_test(script, arguments, profile, timeout, remove_extension)
        print(f"{name}, attempt {attempt}: {'PASS' if passed else 'FAIL'}", flush=True)
        if output:
            print(output, flush=True)
        if passed:
            return {"state": "pass", "attempts": attempt}
        upstream = upstream_sign_in_challenge(name, output, profile)
        if upstream:
            print(f"{name}: deferred because YouTube requires sign-in for {upstream['video']}", flush=True)
            return {"state": "deferred", "attempts": attempt, "upstream": upstream,
                    "detail": (output or "Test timed out")[-1800:]}
    return {"state": "fail", "attempts": 2, "detail": (output or "Test timed out")[-1800:]}


def check_release(version, report):
    extension, report["package_sha256"] = release_folder(version)
    checks = report["checks"]
    checks["Regular thumbnails"] = check_test(
        "Regular thumbnails", "test-desktop-preview.mjs", [extension], "health-desktop-" + version, 120
    )
    checks["Shorts"] = check_test(
        "Shorts", "test-shorts-preview.mjs", [extension], "health-shorts-" + version, 120
    )
    # Chrome cannot share its installed on-device model profile between processes.
    with (HEALTH / "recap-profile.lock").open("a") as model_lock:
        try:
            fcntl.flock(model_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            checks["Live recap"] = {"state": "deferred", "detail": "Model verification is already running"}
        else:
            checks["Live recap"] = check_test(
                "Live recap", "test-locutus-workflow.mjs", [extension],
                "locutus-runtime", 330, remove_extension=True
            )
    if tuple(map(int, version.split("."))) >= (1, 1, 15):
        checks["Watched video retention"] = check_test(
            "Watched video retention", "test-watched-summary.mjs",
            [extension], "health-watched-" + version, 120
        )
    if tuple(map(int, version.split("."))) >= (1, 2, 0):
        checks["Fact Check panel"] = check_test(
            "Fact Check panel", "test-fact-check.mjs", [extension], "health-fact-check-" + version, 90
        )


def timestamp():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", help="Check a specific archived candidate instead of the public release")
    parser.add_argument("--wait-for-lock", action="store_true", help="Wait for an existing browser check")
    arguments = parser.parse_args()
    if arguments.version and not re.fullmatch(r"\d+(?:\.\d+){1,3}", arguments.version):
        parser.error("version must be a Chrome extension version")
    HEALTH.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (HEALTH / "check.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | (0 if arguments.wait_for_lock else fcntl.LOCK_NB))
        except BlockingIOError:
            print("Another health check is running.")
            return 0

        report = {"started": timestamp(), "version": None, "checks": {}}
        report_path = HEALTH / ("candidate.json" if arguments.version else "report.json")
        try:
            if arguments.version:
                report["version"] = arguments.version
            else:
                try:
                    report["version"] = public_version()
                except (OSError, RuntimeError, ValueError, IndexError) as error:
                    print(f"Store lookup failed, retrying: {error}", flush=True)
                    report["version"] = public_version()
            current_package = ROOT / "dist/Quick Summary.zip"
            report["latest_build"] = package_version(current_package) if current_package.is_file() else None
            check_release(report["version"], report)
        except Exception as error:
            report["checks"]["Monitor"] = {"state": "fail", "detail": str(error)}
            print(error, flush=True)
        report["finished"] = timestamp()
        states = [check["state"] for check in report["checks"].values()]
        report["state"] = "fail" if "fail" in states else ("deferred" if "deferred" in states else "pass")
        temporary = report_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(report, indent=2))
        temporary.replace(report_path)
        if arguments.version:
            candidates = HEALTH / "candidates"
            candidates.mkdir(mode=0o700, exist_ok=True)
            version_report = candidates / (arguments.version + ".json")
            temporary = version_report.with_suffix(".tmp")
            temporary.write_text(json.dumps(report, indent=2))
            temporary.replace(version_report)
        print(f"Version {report['version']}: {report['state']}", flush=True)
        return 0 if report["state"] == "pass" or (not arguments.version and report["state"] == "deferred") else 1


if __name__ == "__main__":
    raise SystemExit(main())
