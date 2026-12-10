"""Official MicroPython images: catalog, verified download and cache.

Every image is downloaded to ``<name>.part``, hashed while streaming, checked and
only then moved into place with ``os.replace``. Images with a pinned SHA-256 must
match it; images without one use trust-on-first-use (TOFU): the hash computed on
the first successful download is stored in ``<name>.sha256`` and enforced on every
later use. Cached files are re-hashed before each use.
"""

import hashlib
import os
import threading
import time
from dataclasses import dataclass
from urllib.parse import urljoin

import requests

from app.paths import firmware_dir

MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024   # hard cap for one image
MAX_ATTEMPTS = 3
MAX_REDIRECTS = 5
CONNECT_TIMEOUT_S = 10
READ_TIMEOUT_S = 60

VERIFIED_PINNED = "pinned-sha256"
VERIFIED_TOFU = "tofu-sha256"

# Up to FLASH_MAX_PARALLEL boards are flashed at once and several may need the same
# image: serialise cache checks and downloads so they never share a .part file.
_download_lock = threading.Lock()


@dataclass(frozen=True)
class CatalogImage:
    chip: str
    version: str
    url: str
    sha256: str | None      # None = not pinned yet (trust on first use)
    filename: str           # cache file name; includes the version so a bump never reuses an old file


def _image(chip: str, upstream: str, sha256: str | None, version: str = "v1.24.0") -> CatalogImage:
    return CatalogImage(chip, version, f"https://micropython.org/resources/firmware/{upstream}", sha256, upstream)


# MicroPython stable firmware
CATALOG: dict[str, CatalogImage] = {
    img.chip: img
    for img in (
        _image("esp32", "ESP32_GENERIC-20241025-v1.24.0.bin",
               "648e655fdaa8c31ece4e8f2a5c7815b015a7bca1c8db56246287799164ad9bff"),
        _image("esp32c3", "ESP32_GENERIC_C3-20241025-v1.24.0.bin",
               "48dc337687608c4f98398a0bf1242142bf5282738ba8256aaf517993cf40c27c"),
        _image("esp32s2", "ESP32_GENERIC_S2-20241025-v1.24.0.bin", None),
        _image("esp32s3", "ESP32_GENERIC_S3-20241025-v1.24.0.bin", None),
    )
}

# Backward compatible view (chip id -> URL)
FIRMWARE_URLS = {chip: image.url for chip, image in CATALOG.items()}


class DownloadError(Exception):
    """A download attempt failed; ``transient`` errors are worth retrying."""

    def __init__(self, message: str, transient: bool = False):
        super().__init__(message)
        self.transient = transient


def _log(log_cb, message: str) -> None:
    if log_cb:
        log_cb(message)


def catalog_image(chip: str) -> CatalogImage | None:
    """Catalog entry for a chip id, or None when MicroPython is not offered for it."""
    return CATALOG.get(chip)


def sha256_file(path) -> str:
    """Hex SHA-256 of a file (read in chunks)."""
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def get_fw_path(chip):
    """Cache location for a chip's image (project ./firmware in development,
    the per-user data folder when packaged, so it works from Program Files)."""
    directory = firmware_dir()
    os.makedirs(directory, exist_ok=True)
    image = catalog_image(chip)
    return os.path.join(str(directory), image.filename if image else f"{chip}.bin")


def _sidecar(path: str) -> str:
    return path + ".sha256"


def _read_sidecar(path: str) -> str | None:
    try:
        with open(_sidecar(path), "r", encoding="ascii") as fh:
            token = fh.read().split()[0].lower()
    except (OSError, IndexError, UnicodeDecodeError):
        return None
    return token if len(token) == 64 and all(c in "0123456789abcdef" for c in token) else None


def _write_sidecar(path: str, digest: str) -> None:
    tmp = _sidecar(path) + ".part"
    with open(tmp, "w", encoding="ascii") as fh:
        fh.write(f"{digest}  {os.path.basename(path)}\n")
    os.replace(tmp, _sidecar(path))


def _remove(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


def _discard_cached(path: str) -> None:
    _remove(path)
    _remove(_sidecar(path))


def _expected_hash(image: CatalogImage, path: str) -> str | None:
    """The hash a cached file must have: the pinned one, else the TOFU sidecar."""
    return image.sha256 or _read_sidecar(path)


def fw_verification(chip: str) -> str:
    """``pinned-sha256`` or ``tofu-sha256`` for a catalog chip."""
    image = catalog_image(chip)
    return VERIFIED_PINNED if image and image.sha256 else VERIFIED_TOFU


def _open_https(getter, url: str):
    """GET ``url`` following redirects by hand so a redirect to http:// is never requested."""
    for _ in range(MAX_REDIRECTS + 1):
        if not url.lower().startswith("https://"):
            raise DownloadError(f"Refusing non-HTTPS URL: {url}")
        response = getter(url, timeout=(CONNECT_TIMEOUT_S, READ_TIMEOUT_S), stream=True, allow_redirects=False)
        final = str(getattr(response, "url", "") or url)
        history = [str(getattr(h, "url", "") or "") for h in getattr(response, "history", None) or []]
        if not all(u.lower().startswith("https://") for u in [final, *history] if u):
            _close(response)
            raise DownloadError("Refusing download that was redirected to a non-HTTPS URL.")
        status = response.status_code
        if status in (301, 302, 303, 307, 308):
            location = response.headers.get("location")
            _close(response)
            if not location:
                raise DownloadError(f"Redirect without a Location header (HTTP {status}).")
            url = urljoin(url, location)
            continue
        return response
    raise DownloadError("Too many redirects.")


def _close(response) -> None:
    close = getattr(response, "close", None)
    if close:
        close()


def _download_once(image: CatalogImage, part_path: str, log_cb, getter) -> str:
    """Stream the image into ``part_path``; return its SHA-256. Raises DownloadError."""
    try:
        response = _open_https(getter, image.url)
    except (requests.ConnectionError, requests.Timeout) as exc:
        raise DownloadError(str(exc), transient=True) from exc
    except requests.RequestException as exc:
        raise DownloadError(str(exc)) from exc

    try:
        status = response.status_code
        if status >= 500:
            raise DownloadError(f"Server error (HTTP {status}).", transient=True)
        if status != 200:
            raise DownloadError(f"Download failed (HTTP {status}).")

        try:
            total = int(response.headers.get("content-length") or 0)
        except ValueError:
            total = 0
        if total > MAX_DOWNLOAD_BYTES:
            raise DownloadError(f"Firmware is too large ({total} bytes, limit {MAX_DOWNLOAD_BYTES}).")
        encoded = bool(response.headers.get("content-encoding"))

        digest = hashlib.sha256()
        received = 0
        last_pct = -1
        try:
            with open(part_path, "wb") as fh:
                for chunk in response.iter_content(chunk_size=64 * 1024):
                    if not chunk:
                        continue
                    received += len(chunk)
                    if received > MAX_DOWNLOAD_BYTES:
                        raise DownloadError(f"Firmware exceeds the {MAX_DOWNLOAD_BYTES} byte limit; aborted.")
                    digest.update(chunk)
                    fh.write(chunk)
                    if total and not encoded:
                        pct = min(100, received * 100 // total)
                        if pct != last_pct:
                            last_pct = pct
                            _log(log_cb, f"[DL] {pct}% ({received}/{total} bytes)")
        except (requests.ConnectionError, requests.Timeout, requests.exceptions.ChunkedEncodingError) as exc:
            raise DownloadError(str(exc), transient=True) from exc
        except OSError as exc:
            raise DownloadError(f"Cannot write the firmware file: {exc}") from exc

        if total and not encoded and received != total:
            raise DownloadError(f"Incomplete download ({received} of {total} bytes).", transient=True)
        if received == 0:
            raise DownloadError("The server sent an empty file.", transient=True)
        return digest.hexdigest()
    finally:
        _close(response)


def _download_verified(image: CatalogImage, path: str, log_cb, getter, sleep) -> bool:
    """Download with retries, verify and install atomically. True on success."""
    part = path + ".part"
    _log(log_cb, f"[INFO] Downloading firmware for {image.chip}...")
    _log(log_cb, f"[INFO] URL: {image.url}")
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            digest = _download_once(image, part, log_cb, getter)
        except DownloadError as exc:
            _remove(part)
            if exc.transient and attempt < MAX_ATTEMPTS:
                delay = 2 ** (attempt - 1)
                _log(log_cb, f"[WARN] Download attempt {attempt}/{MAX_ATTEMPTS} failed: {exc}. Retrying in {delay}s...")
                sleep(delay)
                continue
            _log(log_cb, f"[ERROR] Download failed: {exc}")
            return False
        except Exception as exc:     # never leave a partial file behind
            _remove(part)
            _log(log_cb, f"[ERROR] Download failed: {exc}")
            return False

        if image.sha256 and digest != image.sha256:
            _remove(part)
            _log(log_cb, "[ERROR] Downloaded firmware does not match the pinned SHA-256; discarded.")
            _log(log_cb, f"[ERROR] expected {image.sha256}")
            _log(log_cb, f"[ERROR] received {digest}")
            return False
        try:
            os.replace(part, path)
            if not image.sha256:
                _write_sidecar(path, digest)
        except OSError as exc:
            _remove(part)
            _log(log_cb, f"[ERROR] Cannot store the firmware: {exc}")
            return False
        _log(log_cb, f"[OK] Firmware saved to {path}")
        return True
    return False


def _cached_is_valid(image: CatalogImage, path: str, log_cb) -> bool:
    """Re-hash a cached file; log and return False when it must be downloaded again."""
    expected = _expected_hash(image, path)
    if expected is None:
        _log(log_cb, "[WARN] Cached firmware has no recorded SHA-256; downloading it again.")
        return False
    try:
        actual = sha256_file(path)
    except OSError as exc:
        _log(log_cb, f"[WARN] Cannot read cached firmware ({exc}); downloading it again.")
        return False
    if actual != expected:
        _log(log_cb, "[WARN] Cached firmware does not match its SHA-256; deleting it and downloading again.")
        return False
    return True


def download_fw(chip, log_cb=None, *, session=None, sleep=None):
    """Return the path of a verified firmware image for ``chip``, or None on failure.

    ``session`` (an object with ``get``) and ``sleep`` can be injected for tests.
    """
    image = catalog_image(chip)
    if image is None:
        _log(log_cb, f"[ERROR] No firmware URL for chip: {chip}")
        return None

    getter = session.get if session is not None else requests.get
    sleep = sleep or time.sleep
    path = get_fw_path(chip)

    with _download_lock:
        if os.path.exists(path):
            if _cached_is_valid(image, path, log_cb):
                _log(log_cb, f"[INFO] Using cached firmware: {path}")
                _log_trust(image, log_cb)
                return path
            _discard_cached(path)

        if not _download_verified(image, path, log_cb, getter, sleep):
            return None
    _log_trust(image, log_cb)
    return path


def _log_trust(image: CatalogImage, log_cb) -> None:
    if image.sha256:
        _log(log_cb, "[INFO] Firmware SHA-256 verified against the pinned value.")
    else:
        _log(log_cb, f"[WARN] {image.chip} firmware is trusted on first use (TOFU): "
                     "its hash is not pinned in this release, only checked against the first download.")
