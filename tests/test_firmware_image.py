"""ESP image header parsing and per-part validation."""

import tempfile
import unittest
from pathlib import Path

from tests.helpers import ROOT  # noqa: F401
from tests.imagegen import build_image, merged_esp32, partition_table

from app import chips
from app.firmware_image import (
    ImageError,
    flash_size_bytes,
    inspect_image,
    suggest_offset,
    validate_part_bytes,
)


class InspectImageTest(unittest.TestCase):
    def test_chip_ids_map_to_our_chips(self):
        for chip in chips.CHIPS.values():
            if chip.image_chip_id is None:
                continue
            with self.subTest(chip=chip.id):
                info = inspect_image(build_image(chip.image_chip_id))
                self.assertEqual(info.chip_id_from_header, chip.id)
                self.assertTrue(info.magic_ok)
                self.assertEqual(info.segments, 2)

    def test_expected_chip_ids_from_esptool(self):
        from esptool.targets import CHIP_DEFS

        for chip_id, cls in CHIP_DEFS.items():
            if cls.IMAGE_CHIP_ID is not None:
                self.assertEqual(inspect_image(build_image(cls.IMAGE_CHIP_ID)).chip_id_from_header, chip_id)

    def test_unknown_chip_id_is_not_an_error_but_has_no_chip(self):
        info = inspect_image(build_image(0x7777))
        self.assertIsNone(info.chip_id_from_header)
        self.assertEqual(info.raw_chip_id, 0x7777)

    def test_fields(self):
        data = build_image(9, segments=3, size_freq=0x2F, hash_appended=1)
        info = inspect_image(data)
        self.assertEqual(info.segments, 3)
        self.assertEqual(info.flash_size_from_header, "4MB")
        self.assertEqual(info.entry, 0x40080000)
        self.assertEqual(info.size, len(data))
        self.assertTrue(info.hash_appended)
        self.assertFalse(info.is_app)
        self.assertTrue(inspect_image(build_image(9, app=True)).is_app)

    def test_path_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "a.bin"
            path.write_bytes(build_image(5))
            self.assertEqual(inspect_image(path).chip_id_from_header, "esp32c3")
            self.assertEqual(inspect_image(str(path)).chip_id_from_header, "esp32c3")
            with self.assertRaises(ImageError):
                inspect_image(Path(tmp) / "missing.bin")

    def test_errors(self):
        cases = {
            "empty": (b"", "empty"),
            "tiny": (b"\xE9\x02\x02", "too small"),
            "magic": (b"\x7FELF" + bytes(64), "0xE9"),
            "segments zero": (b"\xE9\x00" + bytes(40), "segment count"),
            "segments absurd": (build_image(0)[:1] + b"\x63" + build_image(0)[2:], "segment count"),
            "truncated data": (build_image(0, truncate=40), "truncated"),
            "truncated header": (build_image(0)[:24 + 4], "truncated"),
            "missing checksum": (build_image(0, truncate=1), "truncated"),
        }
        for name, (data, text) in cases.items():
            with self.subTest(case=name):
                with self.assertRaises(ImageError) as ctx:
                    inspect_image(data)
                self.assertIn(text, str(ctx.exception))

    def test_all_ff_file_is_rejected(self):
        with self.assertRaises(ImageError):
            inspect_image(b"\xFF" * 0x3000)

    def test_merged_esp32_image_with_ff_padding(self):
        boot = build_image(0, payload=128)
        data = merged_esp32(boot, partition_table(), build_image(0, app=True, payload=256))
        info = inspect_image(data)
        self.assertEqual(info.header_offset, 0x1000)
        self.assertEqual(info.chip_id_from_header, "esp32")
        self.assertTrue(info.has_partition_table)
        self.assertEqual(suggest_offset(info, "esp32"), 0x0)

    def test_bootloader_first_image_at_0x1000_for_esp32(self):
        """A MicroPython-style ESP32 image starts with the bootloader header directly."""
        boot = build_image(0, payload=128)
        data = boot + b"\xFF" * (0x7000 - len(boot)) + partition_table()
        info = inspect_image(data)
        self.assertEqual(info.header_offset, 0)
        self.assertTrue(info.has_partition_table)          # 0x8000 - 0x1000 in file terms
        self.assertEqual(suggest_offset(info, "esp32"), 0x1000)
        self.assertEqual(suggest_offset(info), 0x1000)     # chip taken from the header

    def test_merged_image_with_0x2000_padding(self):
        """ESP32-C5/P4/H4 load the bootloader from 0x2000, so their merged images pad further."""
        boot = build_image(18, payload=128)                    # ESP32-P4
        data = bytes([0xFF]) * 0x2000 + boot + bytes([0xFF]) * 0x100
        info = inspect_image(data)
        self.assertEqual(info.header_offset, 0x2000)
        self.assertEqual(info.chip_id_from_header, "esp32p4")
        self.assertEqual(suggest_offset(info, "esp32p4"), 0x0)

    def test_wrong_header_is_not_found_in_padding(self):
        with self.assertRaises(ImageError):
            inspect_image(b"\xFF" * 0x1000 + b"\x00" * 64)


class SuggestOffsetTest(unittest.TestCase):
    def test_app_image_goes_to_0x10000(self):
        info = inspect_image(build_image(9, app=True))
        self.assertEqual(suggest_offset(info, "esp32s3"), 0x10000)

    def test_bootloader_offsets_per_chip(self):
        expected = {"esp32": 0x1000, "esp32s2": 0x1000, "esp32s3": 0x0, "esp32c3": 0x0,
                    "esp32p4": 0x2000, "esp32c5": 0x2000, "esp32c6": 0x0}
        for chip_id, offset in expected.items():
            with self.subTest(chip=chip_id):
                info = inspect_image(build_image(chips.CHIPS[chip_id].image_chip_id))
                self.assertEqual(suggest_offset(info, chip_id), offset)

    def test_unknown_chip_defaults_to_zero(self):
        self.assertEqual(suggest_offset(inspect_image(build_image(0x7777))), 0)


class PartValidationTest(unittest.TestCase):
    def test_app_and_bootloader_are_strict(self):
        for label in ("image", "bootloader", "app"):
            with self.subTest(label=label):
                self.assertIsNotNone(validate_part_bytes(build_image(0), label))
                with self.assertRaises(ImageError):
                    validate_part_bytes(b"not an image" * 10, label)

    def test_partition_table(self):
        self.assertIsNone(validate_part_bytes(partition_table(), "partition-table"))
        with self.assertRaises(ImageError):
            validate_part_bytes(b"\x00" * 64, "partition-table")
        with self.assertRaises(ImageError):
            validate_part_bytes(b"\xAA\x50" + bytes(0xC00), "partition-table")

    def test_data_parts_only_need_content(self):
        self.assertIsNone(validate_part_bytes(b"littlefs-image-bytes", "data"))
        self.assertIsNone(validate_part_bytes(b"\xFF" * 8192, "data"))
        with self.assertRaises(ImageError):
            validate_part_bytes(b"", "data")


class FlashSizeLabelTest(unittest.TestCase):
    def test_conversion(self):
        self.assertEqual(flash_size_bytes("4MB"), 4 * 1024 * 1024)
        self.assertIsNone(flash_size_bytes("512KB"))
        self.assertIsNone(flash_size_bytes(None))


if __name__ == "__main__":
    unittest.main()
