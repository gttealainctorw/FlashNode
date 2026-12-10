"""Catalog downloads: integrity, atomic install, caching, TOFU, retries and limits."""

import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import requests

from tests.helpers import ROOT  # noqa: F401

from app import firmware
from app.firmware import CatalogImage

URL = "https://example.test/fw/ESP32_TEST-v9.bin"
PAYLOAD = bytes(range(256)) * 400            # ~100 KB
GOOD = hashlib.sha256(PAYLOAD).hexdigest()


class FakeResponse:
    def __init__(self, body=PAYLOAD, status=200, headers=None, url=URL, history=(), fail_after=None, chunk=10000):
        self.status_code = status
        self.body = body
        self.headers = {"content-length": str(len(body))} if headers is None else headers
        self.url = url
        self.history = list(history)
        self.fail_after = fail_after
        self.chunk = chunk
        self.closed = False

    def iter_content(self, chunk_size=1):
        for i in range(0, len(self.body), self.chunk):
            if self.fail_after is not None and i >= self.fail_after:
                raise requests.ConnectionError("connection reset")
            yield self.body[i:i + self.chunk]

    def close(self):
        self.closed = True


class FakeSession:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.urls = []

    def get(self, url, **kwargs):
        self.urls.append(url)
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


class FirmwareTestCase(unittest.TestCase):
    sha = GOOD

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        patches = [
            mock.patch.object(firmware, "firmware_dir", return_value=Path(self.tmp.name)),
            mock.patch.dict(firmware.CATALOG, {
                "esp32": CatalogImage("esp32", "v9", URL, self.sha, "ESP32_TEST-v9.bin")}),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.log: list[str] = []
        self.sleeps: list[float] = []
        self.path = os.path.join(self.tmp.name, "ESP32_TEST-v9.bin")

    def download(self, *responses):
        session = FakeSession(*responses)
        result = firmware.download_fw("esp32", self.log.append, session=session, sleep=self.sleeps.append)
        return result, session

    def leftovers(self):
        return sorted(n for n in os.listdir(self.tmp.name) if n.endswith(".part"))


class PinnedDownloadTest(FirmwareTestCase):
    def test_success_is_verified_and_atomic(self):
        path, session = self.download(FakeResponse())
        self.assertEqual(path, self.path)
        self.assertEqual(Path(path).read_bytes(), PAYLOAD)
        self.assertEqual(self.leftovers(), [])
        self.assertEqual(session.urls, [URL])
        self.assertFalse(os.path.exists(self.path + ".sha256"))     # pinned images need no sidecar
        self.assertFalse(any(l.startswith("[WARN]") for l in self.log), self.log)

    def test_file_name_contains_the_version(self):
        self.assertIn("v9", os.path.basename(firmware.get_fw_path("esp32")))
        self.assertEqual(os.path.basename(firmware.get_fw_path("unknown")), "unknown.bin")

    def test_download_progress_lines(self):
        self.download(FakeResponse())
        dl = [l for l in self.log if l.startswith("[DL]")]
        pcts = [int(l.split("]")[1].split("%")[0]) for l in dl]
        self.assertEqual(pcts, sorted(set(pcts)))                 # one line per whole percent, increasing
        self.assertEqual(pcts[-1], 100)
        self.assertIn(f"({len(PAYLOAD)}/{len(PAYLOAD)} bytes)", dl[-1])

    def test_hash_mismatch_is_rejected_and_nothing_is_kept(self):
        bad = bytes(reversed(PAYLOAD))
        path, session = self.download(FakeResponse(bad))
        self.assertIsNone(path)
        self.assertFalse(os.path.exists(self.path))
        self.assertEqual(self.leftovers(), [])
        self.assertEqual(self.sleeps, [])                          # not retried
        self.assertTrue(any("does not match the pinned SHA-256" in l for l in self.log), self.log)

    def test_oversized_content_length_is_refused(self):
        resp = FakeResponse(headers={"content-length": str(firmware.MAX_DOWNLOAD_BYTES + 1)})
        path, _ = self.download(resp)
        self.assertIsNone(path)
        self.assertEqual(self.leftovers(), [])
        self.assertTrue(any("too large" in l for l in self.log), self.log)

    def test_stream_over_the_cap_is_aborted_without_content_length(self):
        with mock.patch.object(firmware, "MAX_DOWNLOAD_BYTES", 50_000):
            path, _ = self.download(FakeResponse(headers={}))
        self.assertIsNone(path)
        self.assertEqual(self.leftovers(), [])
        self.assertFalse(os.path.exists(self.path))

    def test_redirect_to_http_is_refused_before_following(self):
        redirect = FakeResponse(b"", status=302, headers={"location": "http://evil.test/fw.bin"})
        path, session = self.download(redirect)
        self.assertIsNone(path)
        self.assertEqual(session.urls, [URL])                      # the http URL was never requested
        self.assertTrue(any("non-HTTPS" in l for l in self.log), self.log)

    def test_https_redirect_is_followed(self):
        redirect = FakeResponse(b"", status=302, headers={"location": "/mirror/fw.bin"})
        path, session = self.download(redirect, FakeResponse(url="https://example.test/mirror/fw.bin"))
        self.assertEqual(path, self.path)
        self.assertEqual(session.urls[1], "https://example.test/mirror/fw.bin")

    def test_response_whose_final_url_or_history_is_http_is_refused(self):
        for resp in (FakeResponse(url="http://example.test/fw.bin"),
                     FakeResponse(history=[FakeResponse(b"", 301, url="http://x.test/")])):
            with self.subTest():
                path, _ = self.download(resp)
                self.assertIsNone(path)

    def test_non_https_catalog_url_is_refused(self):
        with mock.patch.dict(firmware.CATALOG, {"esp32": CatalogImage("esp32", "v9", "http://x.test/a.bin", GOOD, "a.bin")}):
            path, session = self.download()
        self.assertIsNone(path)
        self.assertEqual(session.urls, [])

    def test_transient_errors_are_retried_with_backoff(self):
        path, session = self.download(requests.ConnectionError("down"), FakeResponse(b"", 503), FakeResponse())
        self.assertEqual(path, self.path)
        self.assertEqual(len(session.urls), 3)
        self.assertEqual(self.sleeps, [1, 2])
        self.assertEqual(sum("Retrying" in l for l in self.log), 2)

    def test_gives_up_after_three_attempts(self):
        path, session = self.download(requests.Timeout("t"), requests.Timeout("t"), requests.Timeout("t"))
        self.assertIsNone(path)
        self.assertEqual(len(session.urls), 3)
        self.assertTrue(any(l.startswith("[ERROR] Download failed") for l in self.log), self.log)

    def test_connection_dropped_midway_cleans_the_part_file_and_retries(self):
        path, _ = self.download(FakeResponse(fail_after=30000), FakeResponse())
        self.assertEqual(path, self.path)
        self.assertEqual(self.leftovers(), [])

    def test_truncated_body_is_detected(self):
        short = FakeResponse(PAYLOAD[:1000], headers={"content-length": str(len(PAYLOAD))})
        path, _ = self.download(short, FakeResponse())
        self.assertEqual(path, self.path)                           # retry succeeded
        self.assertEqual(self.sleeps, [1])

    def test_client_errors_are_not_retried(self):
        path, session = self.download(FakeResponse(b"", 404))
        self.assertIsNone(path)
        self.assertEqual(len(session.urls), 1)

    def test_unknown_chip(self):
        self.assertIsNone(firmware.download_fw("esp8266", self.log.append))
        self.assertIn("[ERROR] No firmware URL for chip: esp8266", self.log)


class ConcurrentDownloadTest(FirmwareTestCase):
    """Several boards of the same chip in one job must share a single verified download."""

    def test_parallel_callers_download_once_and_all_get_the_file(self):
        import threading

        started = threading.Event()
        release = threading.Event()

        class SlowSession:
            def __init__(self):
                self.calls = 0

            def get(self, url, **kwargs):
                self.calls += 1
                started.set()
                release.wait(5)
                return FakeResponse()

        session = SlowSession()
        results = []

        def worker():
            results.append(firmware.download_fw("esp32", None, session=session, sleep=lambda s: None))

        threads = [threading.Thread(target=worker) for _ in range(3)]
        for t in threads:
            t.start()
        self.assertTrue(started.wait(5))
        release.set()
        for t in threads:
            t.join(10)
        self.assertEqual(session.calls, 1)
        self.assertEqual(results, [self.path] * 3)
        self.assertEqual(self.leftovers(), [])
        self.assertEqual(firmware.sha256_file(self.path), GOOD)


class CacheTest(FirmwareTestCase):
    def test_valid_cache_is_reused_without_network(self):
        Path(self.path).write_bytes(PAYLOAD)
        path, session = self.download()
        self.assertEqual(path, self.path)
        self.assertEqual(session.urls, [])
        self.assertTrue(any("Using cached firmware" in l for l in self.log))

    def test_tampered_cache_is_deleted_and_downloaded_again(self):
        Path(self.path).write_bytes(b"tampered")
        path, session = self.download(FakeResponse())
        self.assertEqual(path, self.path)
        self.assertEqual(Path(path).read_bytes(), PAYLOAD)
        self.assertEqual(len(session.urls), 1)
        self.assertTrue(any(l.startswith("[WARN]") and "does not match" in l for l in self.log), self.log)

    def test_tampered_cache_and_failed_download_leaves_nothing(self):
        Path(self.path).write_bytes(b"tampered")
        path, _ = self.download(FakeResponse(b"also bad"))
        self.assertIsNone(path)
        self.assertFalse(os.path.exists(self.path))


class TofuTest(FirmwareTestCase):
    sha = None

    def test_first_download_stores_sidecar_and_warns(self):
        path, _ = self.download(FakeResponse())
        self.assertEqual(path, self.path)
        sidecar = Path(self.path + ".sha256").read_text()
        self.assertEqual(sidecar.split()[0], GOOD)
        self.assertTrue(any(l.startswith("[WARN]") and "TOFU" in l for l in self.log), self.log)
        self.assertEqual(firmware.fw_verification("esp32"), firmware.VERIFIED_TOFU)

    def test_later_use_verifies_against_sidecar(self):
        self.download(FakeResponse())
        self.log.clear()
        path, session = self.download()
        self.assertEqual(path, self.path)
        self.assertEqual(session.urls, [])
        self.assertTrue(any("TOFU" in l for l in self.log))

    def test_modified_cache_is_detected(self):
        self.download(FakeResponse())
        Path(self.path).write_bytes(b"evil")
        path, session = self.download(FakeResponse())
        self.assertEqual(Path(path).read_bytes(), PAYLOAD)
        self.assertEqual(len(session.urls), 1)

    def test_cached_file_without_sidecar_is_not_trusted(self):
        Path(self.path).write_bytes(PAYLOAD)
        _, session = self.download(FakeResponse())
        self.assertEqual(len(session.urls), 1)
        self.assertTrue(os.path.exists(self.path + ".sha256"))


class CatalogTest(unittest.TestCase):
    def test_known_hashes_are_pinned(self):
        self.assertEqual(firmware.catalog_image("esp32").sha256,
                         "648e655fdaa8c31ece4e8f2a5c7815b015a7bca1c8db56246287799164ad9bff")
        self.assertEqual(firmware.catalog_image("esp32c3").sha256,
                         "48dc337687608c4f98398a0bf1242142bf5282738ba8256aaf517993cf40c27c")
        self.assertIsNone(firmware.catalog_image("esp32s2").sha256)
        self.assertIsNone(firmware.catalog_image("esp32s3").sha256)
        self.assertIsNone(firmware.catalog_image("esp32c6"))

    def test_firmware_urls_is_derived_and_https(self):
        self.assertEqual(set(firmware.FIRMWARE_URLS), set(firmware.CATALOG))
        for chip, url in firmware.FIRMWARE_URLS.items():
            self.assertTrue(url.startswith("https://"), chip)
            self.assertEqual(url, firmware.CATALOG[chip].url)
            self.assertTrue(url.endswith(firmware.CATALOG[chip].filename))
            self.assertIn(firmware.CATALOG[chip].version, firmware.CATALOG[chip].filename)

    def test_sha256_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "x"
            p.write_bytes(b"abc")
            self.assertEqual(firmware.sha256_file(p), hashlib.sha256(b"abc").hexdigest())


if __name__ == "__main__":
    unittest.main()
