"""Builders for synthetic ESP images used by the firmware tests."""

import struct

APP_DESC_MAGIC = 0xABCD5432


def build_image(chip_id: int = 0, segments: int = 2, size_freq: int = 0x20, *, app: bool = False,
                hash_appended: int = 0, payload: int = 64, truncate: int = 0) -> bytes:
    """A minimal valid ESP32-family image: header, extended header, segments, checksum."""
    out = bytearray(struct.pack("<BBBBI", 0xE9, segments, 0x02, size_freq, 0x40080000))
    out += struct.pack("<BBBBHBHH4xB", 0xEE, 0, 0, 0, chip_id, 0, 0, 0xFFFF, hash_appended)
    for index in range(segments):
        data = bytearray(payload)
        if app and index == 0:
            data[0:4] = struct.pack("<I", APP_DESC_MAGIC)
        out += struct.pack("<II", 0x3F400000 + index * 0x10000, len(data)) + data
    out += b"\x00"                    # checksum byte
    return bytes(out[:len(out) - truncate]) if truncate else bytes(out)


def partition_table(entries: int = 3) -> bytes:
    """Plausible partition table: 0xAA50 entries padded to 32 bytes each."""
    return b"".join(b"\xAA\x50" + bytes(30) for _ in range(entries))


def merged_esp32(bootloader: bytes, table: bytes, app: bytes) -> bytes:
    """Arduino-style merged image for classic ESP32: 0xFF up to 0x1000, bootloader, table at 0x8000, app at 0x10000."""
    out = bytearray(b"\xFF" * 0x1000) + bootloader
    out += b"\xFF" * (0x8000 - len(out)) + table
    out += b"\xFF" * (0x10000 - len(out)) + app
    return bytes(out)
