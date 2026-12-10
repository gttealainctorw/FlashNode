# Firmware cache

FlashNode does not ship firmware. When a chip family is flashed for the first
time, the official MicroPython generic image is downloaded from
<https://micropython.org/download/> and cached:

* running from source: this `firmware/` directory
* packaged application: `%LOCALAPPDATA%\FlashNode\firmware\`

The images are **not** committed to the repository (`firmware/*.bin` is
ignored). The pinned builds, their URLs and SHA-256 checksums are:

| Chip | File | SHA-256 |
|------|------|---------|
| ESP32 | `ESP32_GENERIC-20241025-v1.24.0.bin` | `648e655fdaa8c31ece4e8f2a5c7815b015a7bca1c8db56246287799164ad9bff` |
| ESP32-C3 | `ESP32_GENERIC_C3-20241025-v1.24.0.bin` | `48dc337687608c4f98398a0bf1242142bf5282738ba8256aaf517993cf40c27c` |
| ESP32-S2 | `ESP32_GENERIC_S2-20241025-v1.24.0.bin` | not pinned yet (trust on first use, see below) |
| ESP32-S3 | `ESP32_GENERIC_S3-20241025-v1.24.0.bin` | not pinned yet (trust on first use, see below) |

URLs and hashes are defined in `app/firmware.py` (`CATALOG`); flash offsets in
`app/chips.py` (the MicroPython image starts with the bootloader, so its offset
is the chip's bootloader offset: `0x1000` for ESP32 and ESP32-S2, `0x0` for S3/C3).

## Integrity

* Downloads go to `<name>.part` over HTTPS only (a redirect to `http://` is
  refused), are capped at 8 MiB, hashed while streaming and moved into place
  with `os.replace` only when the SHA-256 matches. Transient errors are retried
  up to 3 times with back-off.
* Cached images are re-hashed before every use; a mismatch deletes the file and
  downloads it again once. Cache file names contain the MicroPython version.
* Images without a pinned hash (S2, S3) use **trust on first use**: the hash of
  the first successful download is stored in `<name>.sha256` next to the image
  and enforced afterwards; the console shows a `[WARN]` because it is not a
  pinned value. Pin it in `CATALOG` once it has been checked.

## Custom firmware

Your own images (single `.bin`, or an ESP-IDF / PlatformIO build folder with
`flasher_args.json`) are not hash-pinned. Before anything is written they are
checked for a valid ESP image header, a chip id matching the detected board,
4 KiB-aligned non-overlapping offsets and a size that fits the board's flash
(`app/firmware_image.py`, `app/firmware_source.py`).
MicroPython is distributed under the MIT License.
