"""Exercise the release gate and retry behavior without Chrome Web Store writes."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import publish

VERSION = "1.1.15"
COMMIT = "a" * 40
DIGEST = "b" * 64


def status(published="1.1.14", submitted=None, state="PENDING_REVIEW", upload=None):
    response = {
        "itemId": publish.ITEM_ID,
        "publishedItemRevisionStatus": {
            "state": "PUBLISHED",
            "distributionChannels": [{"crxVersion": published, "deployPercentage": 100}],
        },
    }
    if submitted:
        response["submittedItemRevisionStatus"] = {
            "state": state, "distributionChannels": [{"crxVersion": submitted}],
        }
    if upload:
        response["lastAsyncUploadState"] = upload
    return response


class PublishingTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        paths = patch.multiple(publish, QUEUE=root / "queue.json", NEXT=root / "next.json", STATUS=root / "status.json")
        paths.start()
        self.addCleanup(paths.stop)
        self.store = Mock()
        self.store.status.return_value = status()
        self.store.upload.return_value = {"uploadState": "SUCCEEDED", "crxVersion": VERSION}
        self.store.publish.return_value = {"state": "PENDING_REVIEW"}
        verifier = patch.object(publish, "verify_candidate", return_value=(root / "release.zip", DIGEST))
        verifier.start()
        self.addCleanup(verifier.stop)
        synchronizer = patch.object(publish, "sync_source")
        synchronizer.start()
        self.addCleanup(synchronizer.stop)
        publish.enqueue(VERSION, COMMIT)

    def test_submit_and_reconcile_without_duplicate_upload(self):
        self.store.status.side_effect = [status(), status(submitted=VERSION),
                                         status(submitted=VERSION), status(published=VERSION)]
        self.assertEqual(publish.process(self.store)["phase"], "submitted")
        self.assertEqual(publish.process(self.store)["phase"], "submitted")
        self.assertEqual(publish.process(self.store)["phase"], "live")
        self.store.upload.assert_called_once()
        self.store.publish.assert_called_once()

    def test_wait_for_asynchronous_upload(self):
        self.store.upload.return_value = {"uploadState": "IN_PROGRESS"}
        self.assertEqual(publish.process(self.store)["phase"], "awaiting_upload")
        self.store.status.return_value = status(upload="IN_PROGRESS")
        self.assertEqual(publish.process(self.store)["phase"], "awaiting_upload")
        self.store.status.side_effect = [status(upload="SUCCEEDED"), status(submitted=VERSION)]
        self.assertEqual(publish.process(self.store)["phase"], "submitted")
        self.store.upload.assert_called_once()
        self.store.publish.assert_called_once()

    def test_other_submission_is_preserved(self):
        self.store.status.return_value = status(submitted="1.1.13")
        self.assertEqual(publish.process(self.store)["phase"], "ready")
        self.store.upload.assert_not_called()
        self.store.publish.assert_not_called()

    def test_rejected_version_stops(self):
        self.store.status.return_value = status(submitted=VERSION, state="REJECTED")
        self.assertEqual(publish.process(self.store)["phase"], "blocked")
        self.store.upload.assert_not_called()
        self.store.publish.assert_not_called()

    def test_uncertain_upload_never_publishes(self):
        self.store.upload.side_effect = RuntimeError("response lost")
        with self.assertRaises(RuntimeError):
            publish.process(self.store)
        self.assertEqual(publish.process(self.store)["phase"], "blocked")
        self.store.upload.assert_called_once()
        self.store.publish.assert_not_called()

    def test_wrong_version_never_publishes(self):
        self.store.upload.return_value = {"uploadState": "SUCCEEDED", "crxVersion": "1.1.13"}
        self.assertEqual(publish.process(self.store)["phase"], "blocked")
        self.store.publish.assert_not_called()


    def test_stage_next_version_while_review_is_pending(self):
        following = "1.1.16"
        staged = publish.enqueue(following, COMMIT)
        self.assertEqual(staged["phase"], "waiting")
        self.assertEqual(publish.read_json(publish.QUEUE)["version"], VERSION)
        self.store.status.side_effect = [
            status(submitted=VERSION),
            status(published=VERSION),
            status(published=VERSION),
            status(published=VERSION, submitted=following),
        ]
        self.assertEqual(publish.process(self.store)["phase"], "submitted")
        self.store.upload.assert_not_called()
        self.assertTrue(publish.NEXT.is_file())
        self.store.upload.return_value = {"uploadState": "SUCCEEDED", "crxVersion": following}
        result = publish.process(self.store)
        self.assertEqual((result["version"], result["phase"]), (following, "submitted"))
        self.assertFalse(publish.NEXT.exists())
        self.store.upload.assert_called_once()
        self.store.publish.assert_called_once()

    def test_stage_next_version_preserves_rejected_review(self):
        publish.enqueue("1.1.16", COMMIT)
        self.store.status.return_value = status(submitted=VERSION, state="REJECTED")
        self.assertEqual(publish.process(self.store)["phase"], "blocked")
        self.assertTrue(publish.NEXT.is_file())
        self.store.upload.assert_not_called()
        self.store.publish.assert_not_called()


class CandidateGateTests(unittest.TestCase):
    def test_requires_all_checks_and_archive_bytes_match_commit(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archives = root / "releases"
            archives.mkdir()
            health = root / "health"
            health.mkdir()
            package = archives / f"Quick Summary {VERSION}.zip"
            manifest = json.dumps({"version": VERSION}).encode()
            script = b"console.log('ready')"
            with zipfile.ZipFile(package, "w") as archive:
                archive.writestr("manifest.json", manifest)
                archive.writestr("worker.js", script)
            digest = hashlib.sha256(package.read_bytes()).hexdigest()
            package.with_suffix(".sha256").write_text(digest)
            report = {
                "version": VERSION, "state": "pass", "package_sha256": digest,
                "checks": {name: {"state": "pass"} for name in publish.REQUIRED_CHECKS},
            }

            def git(*command):
                if command[0] == "ls-tree":
                    output = b"extension/manifest.json\nextension/worker.js\n"
                else:
                    output = manifest if command[-1].endswith("manifest.json") else script
                return subprocess.CompletedProcess(command, 0, stdout=output)

            with patch.multiple(publish, ARCHIVES=archives, HEALTH=health), patch.object(publish, "git", side_effect=git):
                publish.write_json(health / "candidate.json", report)
                self.assertEqual(publish.verify_candidate(VERSION, COMMIT), (package, digest))
                report["checks"]["Shorts"] = {"state": "fail"}
                publish.write_json(health / "candidate.json", report)
                with self.assertRaisesRegex(RuntimeError, "pass all browser checks"):
                    publish.verify_candidate(VERSION, COMMIT)
                report["checks"]["Shorts"] = {"state": "pass"}
                report["package_sha256"] = "0" * 64
                publish.write_json(health / "candidate.json", report)
                with self.assertRaisesRegex(RuntimeError, "pass all browser checks"):
                    publish.verify_candidate(VERSION, COMMIT)


if __name__ == "__main__":
    unittest.main()
