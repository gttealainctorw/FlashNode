"""Validation of ESP firmware images (pure Python, no esptool needed).

An ESP32-family application or bootloader image starts with::

    byte 0      magic 0xE9
    byte 1      segment count (1..16)
    byte 2      flash mode
    byte 3      flash size (high nibble) | flash frequency (low nibble)
    bytes 4-7   entry point (little endian)
    bytes 8-23  extended header: wp pin, 3 drive bytes, ``chip_id`` u16 (file offset 12),
                min revision, min/max full revision, 4 padding bytes, hash-appended flag
    then        ``segments`` x (load address u32, length u32, data)

The layout is the one esptool's ``ESP32FirmwareImage`` reads. Partition tables
(magic ``AA 50``) and raw data images are checked by :func:`validate_part_bytes`
only for size/magic, never as application images.
"""

import os
import struct
from dataclasses import dataclass

from app import chips

IMAGE_MAGIC = 0xE9
PARTITION_TABLE_MAGIC = b"\xAA\x50"
MAX_SEGMENTS = 16
PADDED_HEADER_OFFSET = 0x1000      # merged ESP32/S2 images start with 0xFF padding up to the bootloader
PADDED_HEADER_OFFSETS = (0x1000, 0x2000)   # bootloader offsets that leave 0xFF padding in a merged image
APP_DESC_MAGIC = 0xABCD5432        # esp_app_desc_t.magic_word, first word of the first segment's data
DEFAULT_APP_OFFSET = 0x10000
MAX_IMAGE_BYTES = 16 * 1024 * 1024

_COMMON = struct.Struct("<BBBBI")
_EXTENDED = struct.Struct("<BBBBHBHH4xB")
_SEGMENT = struct.Struct("<II")
_FLASH_SIZE_NIBBLE = {0: "1MB", 1: "2MB", 2: "4MB", 3: "8MB", 4: "16MB", 5: "32MB", 6: "64MB", 7: "128MB"}

STRICT_LABELS = frozenset({"image", "bootloader", "app"})   # checked as ESP images


class ImageError(Exception):
    """A firmware image is unusable; the message is short and meant for the user."""


@dataclass(frozen=True)
class ImageInfo:
    magic_ok: bool
    segments: int
    chip_id_from_header: str | None       # our chip id ("esp32s3"); None when the id is unknown
    flash_size_from_header: str | None    # "4MB"...; None when the nibble is not a known size
    entry: int
    size: int                             # size of the whole file
    hash_appended: bool
    header_offset: int = 0                # 0, or 0x1000 for a merged image with 0xFF padding
    raw_chip_id: int | None = None        # chip_id field as stored in the header
    is_app: bool = False                  # first segment carries an esp_app_desc_t
    has_partition_table: bool = False     # partition table found where it would sit in flash


def flash_size_bytes(label: str | None) -> int | None:
    """``"4MB"`` -> 4194304; None for anything else."""
    if not label or not label.endswith("MB") or not label[:-2].isdigit():
        return None
    return int(label[:-2]) * 1024 * 1024


def _read(source: "bytes | bytearray | memoryview | str | os.PathLike") -> bytes:
    if isinstance(source, (bytes, bytearray, memoryview)):
        return bytes(source)
    try:
        with open(source, "rb") as fh:
            data = fh.read(MAX_IMAGE_BYTES + 1)
    except OSError as exc:
        raise ImageError(f"Cannot read file: {exc.strerror or exc}") from exc
    return data


def _is_blank_padding(data: bytes, length: int) -> bool:
    return len(data) > length and data[:length].count(0xFF) == length


def _header_base(data: bytes) -> int:
    """Where the image header starts: 0, or after the 0xFF padding of a merged image
    (0x1000 for ESP32/S2, 0x2000 for C5/P4/H4)."""
    if data[:1] == bytes([0xFF]):
        for offset in PADDED_HEADER_OFFSETS:
            if _is_blank_padding(data, offset) and data[offset:offset + 1] == bytes([IMAGE_MAGIC]):
                return offset
        for offset in PADDED_HEADER_OFFSETS:
            if _is_blank_padding(data, offset):
                return offset
    return 0


def inspect_image(source: "bytes | str | os.PathLike") -> ImageInfo:
    """Parse and sanity-check an ESP application/bootloader image; raises :class:`ImageError`."""
    data = _read(source)
    if not data:
        raise ImageError("The file is empty.")
    if len(data) > MAX_IMAGE_BYTES:
        raise ImageError("The file is larger than 16 MiB.")

    base = _header_base(data)
    header_end = base + _COMMON.size + _EXTENDED.size
    if len(data) < header_end:
        raise ImageError("The file is too small to be an ESP image.")

    magic, segments, _mode, size_freq, entry = _COMMON.unpack_from(data, base)
    if magic != IMAGE_MAGIC:
        raise ImageError(f"Not an ESP image (first byte is {magic:#04x}, expected 0xE9).")
    if not 1 <= segments <= MAX_SEGMENTS:
        raise ImageError(f"Invalid segment count ({segments}); this does not look like an ESP image.")

    ext = _EXTENDED.unpack_from(data, base + _COMMON.size)
    raw_chip_id, hash_flag = ext[4], ext[8]
    chip = chips.chip_from_image_id(raw_chip_id)

    pos = header_end
    first_data_pos = None
    for _ in range(segments):
        if pos + _SEGMENT.size > len(data):
            raise ImageError("The image is truncated (cut inside a segment header).")
        _load, length = _SEGMENT.unpack_from(data, pos)
        pos += _SEGMENT.size
        if first_data_pos is None:
            first_data_pos = pos
        if length > len(data) - pos:
            raise ImageError("The image is truncated (a segment is longer than the file).")
        pos += length
    if pos >= len(data):
        raise ImageError("The image is truncated (checksum byte missing).")

    is_app = (first_data_pos is not None and first_data_pos + 4 <= len(data)
              and struct.unpack_from("<I", data, first_data_pos)[0] == APP_DESC_MAGIC)

    table_at = 0x8000 if base else 0x8000 - (chip.bootloader_offset if chip else 0)
    has_table = data[table_at:table_at + 2] == PARTITION_TABLE_MAGIC

    return ImageInfo(
        magic_ok=True,
        segments=segments,
        chip_id_from_header=chip.id if chip else None,
        flash_size_from_header=_FLASH_SIZE_NIBBLE.get(size_freq >> 4),
        entry=entry,
        size=len(data),
        hash_appended=hash_flag == 1,
        header_offset=base,
        raw_chip_id=raw_chip_id,
        is_app=is_app,
        has_partition_table=has_table,
    )


def validate_part_bytes(source: "bytes | str | os.PathLike", label: str) -> ImageInfo | None:
    """Check one flash part according to its label.

    ``image``/``bootloader``/``app`` are parsed strictly and their :class:`ImageInfo`
    returned. ``partition-table`` must start with the 0xAA50 magic. Any other label
    (``data``) only has to be non-empty. Raises :class:`ImageError`.
    """
    if label in STRICT_LABELS:
        return inspect_image(source)
    data = _read(source)
    if not data:
        raise ImageError("The file is empty.")
    if len(data) > MAX_IMAGE_BYTES:
        raise ImageError("The file is larger than 16 MiB.")
    if label == "partition-table":
        if data[:2] != PARTITION_TABLE_MAGIC:
            raise ImageError("Not a partition table (missing 0xAA50 magic).")
        if len(data) > 0xC00:
            raise ImageError("The partition table is larger than 3 KiB.")
    return None


def suggest_offset(info: ImageInfo, chip: str | None = None) -> int:
    """Flash offset where a single image most likely belongs.

    * merged image with 0xFF padding -> 0x0 (it already contains the bootloader offset)
    * application image -> 0x10000 (default factory partition)
    * bootloader-first image -> the chip's bootloader offset (0x1000 ESP32/S2, 0x2000 P4/C5, else 0x0)
    """
    if info.header_offset:
        return 0x0
    if info.is_app:
        return DEFAULT_APP_OFFSET
    chip_id = chip or info.chip_id_from_header
    entry = chips.CHIPS.get(chip_id) if chip_id else None
    return entry.bootloader_offset if entry else 0x0
