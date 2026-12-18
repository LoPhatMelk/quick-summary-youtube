#!/usr/bin/env python3
"""Submit an exact, verified Quick Summary release through Chrome Web Store API v2."""

import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = Path.home() / ".local/share/quick-summary-youtube"
PUBLISHER = RUNTIME / "publisher"
HEALTH = RUNTIME / "health"
ARCHIVES = ROOT / "dist/releases"
QUEUE = PUBLISHER / "queue.json"
NEXT = PUBLISHER / "next.json"
KEY = PUBLISHER / "service-account.json"
STATUS = PUBLISHER / "status.json"
ITEM_ID = "mfifjdicmdehoimpjccnmjmcekakbbmd"
SCOPE = "https://www.googleapis.com/auth/chromewebstore"
HOST = "https://chromewebstore.googleapis.com"
REQUIRED_CHECKS = {"Regular thumbnails", "Shorts", "Live recap", "Watched video retention"}
TERMINAL = {"live", "superseded", "blocked"}


def timestamp():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def read_json(path):
    return json.loads(path.read_text())


def write_json(path, data):
    path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, indent=2) + "\n")
    temporary.chmod(0o600)
    temporary.replace(path)


def version_key(version):
    if not isinstance(version, str) or not re.fullmatch(r"(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}", version):
        raise ValueError("Invalid Chrome extension version")
    parts = tuple(map(int, version.split(".")))
    if max(parts) > 65535:
        raise ValueError("Chrome extension version component exceeds 65535")
    return parts + (0,) * (4 - len(parts))


def git(*args, cwd=ROOT, check=True):
    return subprocess.run(
        ["git", *args], cwd=cwd, check=check, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    )


def release(version):
    version_key(version)
    package = ARCHIVES / ("Quick Summary " + version + ".zip")
    digest = hashlib.sha256(package.read_bytes()).hexdigest()
    if package.with_suffix(".sha256").read_text().split()[0] != digest:
        raise RuntimeError("Release archive checksum does not match")
    with zipfile.ZipFile(package) as archive:
        if archive.testzip() or json.loads(archive.read("manifest.json"))["version"] != version:
            raise RuntimeError("Release archive is corrupt or has the wrong version")
    return package, digest


def verify_candidate(version, commit):
    package, digest = release(version)
    report_path = HEALTH / "candidates" / (version + ".json")
    if not report_path.is_file():
        report_path = HEALTH / "candidate.json"
    report = read_json(report_path)
    checks = report.get("checks", {})
    if (
        report.get("version") != version or report.get("state") != "pass"
        or report.get("package_sha256") != digest
        or not REQUIRED_CHECKS <= set(checks)
        or any(check.get("state") != "pass" for check in checks.values())
    ):
        raise RuntimeError("Candidate must pass all browser checks against this exact ZIP")
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("A complete Git commit SHA is required")
    tracked = git("ls-tree", "-r", "--name-only", commit, "extension").stdout.decode().splitlines()
    with zipfile.ZipFile(package) as archive:
        if set(tracked) != {"extension/" + name for name in archive.namelist()}:
            raise RuntimeError("Release file list differs from its Git commit")
        for name in archive.namelist():
            if archive.read(name) != git("show", f"{commit}:extension/{name}").stdout:
                raise RuntimeError("Release contents differ from its Git commit")
    return package, digest


def enqueue(version, commit):
    _, digest = verify_candidate(version, commit)
    previous = read_json(QUEUE) if QUEUE.is_file() else None
    if previous and previous["version"] == version and previous["sha256"] == digest:
        return previous
    if NEXT.is_file():
        following = read_json(NEXT)
        if following["version"] == version and following["sha256"] == digest:
            return following
        raise RuntimeError("Another verified release is already staged")
    entry = {
        "version": version, "sha256": digest, "commit": commit,
        "phase": "ready", "queued": timestamp(), "updated": timestamp(),
    }
    if previous and previous["phase"] not in {"live", "superseded"}:
        if version_key(version) <= version_key(previous["version"]):
            raise RuntimeError("The following release must have a newer version")
        entry.update(phase="waiting", detail="Waiting for the current Store submission")
        write_json(NEXT, entry)
    else:
        write_json(QUEUE, entry)
    return entry


def set_phase(entry, phase, detail):
    entry.update(phase=phase, detail=detail, updated=timestamp())
    write_json(QUEUE, entry)
    print(f"{entry['version']}: {phase} - {detail}", flush=True)
    return entry


def sync_source(commit):
    git("fetch", "--quiet", "origin", "main")
    remote = git("rev-parse", "origin/main").stdout.decode().strip()
    if git("merge-base", "--is-ancestor", commit, remote, check=False).returncode == 0:
        return
    head = git("rev-parse", "HEAD").stdout.decode().strip()
    if git("symbolic-ref", "--short", "HEAD").stdout.decode().strip() != "main":
        raise RuntimeError("Authoritative workspace is not on main")
    if git("status", "--porcelain").stdout:
        raise RuntimeError("Authoritative workspace has uncommitted changes")
    if head != commit:
        if git("rev-parse", commit + "^").stdout.decode().strip() != head or head != remote:
            raise RuntimeError("Source advanced while the repair ran; preserve both branches")
        git("merge", "--ff-only", commit)
    if git("merge-base", "--is-ancestor", remote, commit, check=False).returncode:
        raise RuntimeError("Public source advanced; reconcile the verified candidate")
    git("push", "origin", commit + ":refs/heads/main")


class Store:
    def __init__(self):
        from google.oauth2 import service_account
        from google.auth.transport.requests import AuthorizedSession
        if not KEY.is_file() or KEY.stat().st_mode & 0o077:
            raise RuntimeError("Chrome Web Store API service account key is missing or not private")
        config = read_json(PUBLISHER / "config.json")
        publisher_id = config["publisher_id"]
        if not re.fullmatch(r"[a-f0-9-]{36}", publisher_id):
            raise RuntimeError("Invalid Chrome Web Store publisher ID")
        self.item = f"publishers/{publisher_id}/items/{ITEM_ID}"
        credentials = service_account.Credentials.from_service_account_file(str(KEY), scopes=[SCOPE])
        self.session = AuthorizedSession(credentials)

    def request(self, method, action, upload_path=None, body=None):
        from requests import RequestException
        from google.auth.exceptions import GoogleAuthError
        prefix = "/upload/v2/" if upload_path else "/v2/"
        options = {"timeout": (15, 120)}
        if upload_path:
            options.update(data=upload_path.read_bytes(), headers={"Content-Type": "application/zip"})
        elif body is not None:
            options["json"] = body
        try:
            response = self.session.request(method, HOST + prefix + self.item + ":" + action, **options)
        except (RequestException, GoogleAuthError) as error:
            raise RuntimeError(f"Store {action} transport failed ({type(error).__name__})") from error
        if not response.ok:
            try:
                reason = response.json()["error"]["status"]
            except (ValueError, KeyError, TypeError):
                reason = "HTTP error"
            raise RuntimeError(f"Store {action} failed: HTTP {response.status_code} {reason}")
        payload = response.json()
        if payload.get("itemId") != ITEM_ID:
            raise RuntimeError("Chrome Web Store returned an unexpected item")
        return payload

    def status(self):
        return self.request("GET", "fetchStatus")

    def upload(self, package):
        return self.request("POST", "upload", upload_path=package)

    def publish(self):
        return self.request("POST", "publish", body={"publishType": "DEFAULT_PUBLISH", "skipReview": False})


def revision(status, name):
    data = status.get(name) or {}
    versions = [channel["crxVersion"] for channel in data.get("distributionChannels", []) if channel.get("crxVersion")]
    return {"state": data.get("state"), "versions": sorted(set(versions), key=version_key)}


def store_status(store):
    raw = store.status()
    status = {
        "checked": timestamp(),
        "published": revision(raw, "publishedItemRevisionStatus"),
        "submitted": revision(raw, "submittedItemRevisionStatus"),
        "upload": raw.get("lastAsyncUploadState"),
        "warned": bool(raw.get("warned")), "taken_down": bool(raw.get("takenDown")),
    }
    write_json(STATUS, status)
    return status


def process_current(store):
    status = store_status(store)
    if not QUEUE.is_file():
        return status
    entry = read_json(QUEUE)
    version = entry["version"]
    phase = entry["phase"]
    published = status["published"]
    submitted = status["submitted"]
    if version in published["versions"] and published["state"] == "PUBLISHED":
        return set_phase(entry, "live", "The requested version is published")
    if published["versions"] and max(map(version_key, published["versions"])) > version_key(version):
        return set_phase(entry, "superseded", "A newer version is already published")
    if version in submitted["versions"]:
        if submitted["state"] == "PENDING_REVIEW":
            if phase != "submitted":
                return set_phase(entry, "submitted", "Google accepted the version for review")
            return entry
        if submitted["state"] in {"REJECTED", "CANCELLED", "STAGED"}:
            return set_phase(entry, "blocked", "Store revision state: " + submitted["state"])
    if phase in TERMINAL:
        return entry
    if status["warned"] or status["taken_down"]:
        return set_phase(entry, "blocked", "Google flagged the published item")
    if submitted["state"] in {"PENDING_REVIEW", "STAGED"}:
        print("Waiting for the existing Chrome Web Store submission.", flush=True)
        return entry
    if submitted["state"] in {"REJECTED", "CANCELLED"}:
        return set_phase(entry, "blocked", "Existing submission needs attention: " + submitted["state"])
    if phase in {"uploading", "publishing", "submitted"}:
        return set_phase(entry, "blocked", "Previous Store action has an uncertain result; reconcile the dashboard")
    package, digest = verify_candidate(version, entry["commit"])
    if digest != entry["sha256"]:
        raise RuntimeError("Queued package changed")
    sync_source(entry["commit"])
    if phase == "awaiting_upload":
        if status["upload"] == "IN_PROGRESS":
            return entry
        if status["upload"] != "SUCCEEDED":
            return set_phase(entry, "blocked", "Asynchronous upload status: " + str(status["upload"]))
        set_phase(entry, "uploaded", "The asynchronous upload completed")
        phase = "uploaded"
    if phase == "ready":
        if status["upload"] == "IN_PROGRESS":
            print("Waiting for the existing upload.", flush=True)
            return entry
        set_phase(entry, "uploading", "Uploading verified archive")
        result = store.upload(package)
        if result.get("uploadState") == "IN_PROGRESS":
            return set_phase(entry, "awaiting_upload", "Google is processing the upload")
        if result.get("uploadState") != "SUCCEEDED" or result.get("crxVersion") != version:
            return set_phase(entry, "blocked", "Store did not confirm the exact uploaded version")
        set_phase(entry, "uploaded", "Google confirmed the uploaded version")
        phase = "uploaded"
    if phase == "uploaded":
        set_phase(entry, "publishing", "Submitting for normal Google review")
        result = store.publish()
        if result.get("state") not in {"PENDING_REVIEW", "PUBLISHED"}:
            return set_phase(entry, "blocked", "Unexpected publish state: " + str(result.get("state")))
        set_phase(entry, "submitted", "Google accepted the release")
        # Confirm the version using the authoritative status method.
        confirmed = store_status(store)
        if version in confirmed["published"]["versions"] and confirmed["published"]["state"] == "PUBLISHED":
            return set_phase(entry, "live", "The requested version is published")
    return entry


def process(store):
    if NEXT.is_file() and not QUEUE.is_file():
        raise RuntimeError("The current release queue is missing; preserve the following release")
    if NEXT.is_file():
        current = read_json(QUEUE)
        following = read_json(NEXT)
        if current["version"] == following["version"] and current["sha256"] == following["sha256"]:
            # A previous promotion wrote the current queue before removing the staged entry.
            NEXT.unlink()
    result = process_current(store)
    if NEXT.is_file() and result.get("phase") in {"live", "superseded"}:
        following = read_json(NEXT)
        if version_key(following["version"]) <= version_key(result["version"]):
            raise RuntimeError("The staged release version did not advance")
        following.update(phase="ready", detail="Previous release is published", updated=timestamp())
        write_json(QUEUE, following)
        NEXT.unlink()
        return process_current(store)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    command = parser.add_mutually_exclusive_group(required=True)
    command.add_argument("--status", action="store_true")
    command.add_argument("--enqueue", metavar="VERSION")
    command.add_argument("--run", action="store_true")
    parser.add_argument("--commit", help="Git SHA for the verified candidate (default: HEAD)")
    args = parser.parse_args()
    PUBLISHER.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.umask(0o077)
    try:
        with (PUBLISHER / "publish.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if args.enqueue:
                commit = args.commit or git("rev-parse", "HEAD").stdout.decode().strip()
                result = enqueue(args.enqueue, commit)
            elif args.status:
                result = store_status(Store())
            else:
                result = process(Store())
        print(json.dumps(result, indent=2))
    except Exception as error:
        # The credential file and bearer token are never printed.
        print(f"Publishing stopped: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
