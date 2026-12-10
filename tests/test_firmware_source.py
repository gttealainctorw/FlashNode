"""Custom firmware plans: single .bin, build folders, validation."""

import json
import os
import tempfile
import dataclasses
import unittest
from pathlib import Path
from unittest import mock

from tests.helpers import ROOT  # noqa: F401
from tests.imagegen import build_image, merged_esp32, partition_table

from app import firmware, firmware_source as fs
from app.firmware_image import ImageError

MB = 1024 * 1024


def part(offset, size, label="image", name="f.bin", sha="0" * 64):
    return fs.FlashPart(offset, f"/x/{name}", size, sha, label)


def plan(*parts, target="esp32s3", source="custom", flash_size=None):
    return fs.FirmwarePlan(source, "test", tuple(parts), target, fs.VERIFY_HEADER, flash_size)


class TempDirCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def write(self, rel, data):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path


class LoadSingleBinTest(TempDirCase):
    def test_app_image_defaults_to_0x10000(self):
        path = self.write("app.bin", build_image(9, app=True))
        result = fs.load_single_bin(path)
        self.assertEqual(result.source, "custom")
        self.assertEqual(result.target_chip, "esp32s3")
        self.assertEqual(result.verification, "header-checked")
        self.assertEqual(result.parts[0].offset, 0x10000)
        self.assertEqual(result.parts[0].label, "app")
        self.assertEqual(result.parts[0].sha256, firmware.sha256_file(path))
        self.assertEqual(result.parts[0].size, path.stat().st_size)
        self.assertEqual(result.name, "app.bin")

    def test_explicit_offset_and_chip_hint(self):
        path = self.write("boot.bin", build_image(0))
        self.assertEqual(fs.load_single_bin(path, offset=0x2000).parts[0].offset, 0x2000)
        self.assertEqual(fs.load_single_bin(path, chip="esp32").parts[0].offset, 0x1000)

    def test_merged_esp32_goes_to_zero(self):
        data = merged_esp32(build_image(0), partition_table(), build_image(0, app=True))
        self.assertEqual(fs.load_single_bin(self.write("m.bin", data)).parts[0].offset, 0)

    def test_invalid_images_raise_with_file_name(self):
        for name, data in (("empty.bin", b""), ("junk.bin", b"hello world" * 10),
                           ("cut.bin", build_image(0, truncate=30))):
            with self.subTest(name=name):
                with self.assertRaises(ImageError) as ctx:
                    fs.load_single_bin(self.write(name, data))
                self.assertIn(name, str(ctx.exception))

    def test_missing_file(self):
        with self.assertRaises(ImageError):
            fs.load_single_bin(self.root / "nope.bin")

    def test_data_label_needs_offset_and_skips_header_check(self):
        path = self.write("fs.bin", b"littlefs" * 100)
        with self.assertRaises(ImageError):
            fs.load_single_bin(path, label="data")
        result = fs.load_single_bin(path, offset=0x200000, label="data")
        self.assertEqual(result.parts[0].label, "data")
        self.assertIsNone(result.target_chip)

    def test_file_over_16_mib(self):
        path = self.write("big.bin", build_image(0))
        with mock.patch.object(fs, "MAX_FILE_BYTES", 10):
            with mock.patch("app.firmware_image.MAX_IMAGE_BYTES", 10 * MB):
                with self.assertRaises(ImageError):
                    fs.load_single_bin(path)


class BuildDirTest(TempDirCase):
    def make_build(self, files=None, extra_chip="esp32s3", chip_id=9):
        self.write("bootloader/bootloader.bin", build_image(chip_id))
        self.write("partition_table/partition-table.bin", partition_table())
        self.write("app.bin", build_image(chip_id, app=True, size_freq=0x20))
        args = {
            "write_flash_args": ["--flash_mode", "dio"],
            "flash_files": files or {
                "0x0": "bootloader/bootloader.bin",
                "0x8000": "partition_table/partition-table.bin",
                "0x10000": "app.bin",
            },
            "bootloader": {"offset": "0x0", "file": "bootloader/bootloader.bin"},
            "app": {"offset": "0x10000", "file": "app.bin"},
            "partition-table": {"offset": "0x8000", "file": "partition_table/partition-table.bin"},
            "extra_esptool_args": {"chip": extra_chip, "after": "hard_reset"},
        }
        self.write("flasher_args.json", json.dumps(args).encode())

    def test_esp_idf_build(self):
        self.make_build()
        result = fs.load_build_dir(self.root)
        self.assertEqual([p.offset for p in result.parts], [0, 0x8000, 0x10000])
        self.assertEqual([p.label for p in result.parts], ["bootloader", "partition-table", "app"])
        self.assertEqual(result.target_chip, "esp32s3")
        self.assertEqual(result.header_flash_size, "4MB")
        self.assertEqual(result.offset_summary(), "0x0, 0x8000, 0x10000")
        self.assertEqual(len(result.sha256), 64)
        self.assertEqual(result.total_size, sum(p.size for p in result.parts))

    def test_build_subfolder_is_found(self):
        project = self.root
        self.root = project / "build"
        self.root.mkdir()
        self.make_build()
        result = fs.load_build_dir(project)          # pointing at the project folder finds build/
        self.assertEqual(len(result.parts), 3)
        self.assertEqual(result.name, project.name)

    def test_unlabelled_files_are_guessed(self):
        self.make_build(files={"0x1000": "bootloader/bootloader.bin", "0x8000": "partition_table/partition-table.bin",
                               "0xe000": "boot_app0.bin", "0x10000": "app.bin"})
        self.write("boot_app0.bin", b"\xFF" * 8192)
        args = json.loads((self.root / "flasher_args.json").read_text())
        args.pop("bootloader"); args.pop("app"); args.pop("partition-table")
        (self.root / "flasher_args.json").write_text(json.dumps(args))
        result = fs.load_build_dir(self.root)
        self.assertEqual({p.offset: p.label for p in result.parts},
                         {0x1000: "bootloader", 0x8000: "partition-table", 0xE000: "data", 0x10000: "app"})

    def test_path_traversal_is_rejected(self):
        self.make_build()
        self.write("../outside.bin", build_image(9))
        outside = self.root.parent / "outside.bin"
        self.addCleanup(lambda: outside.exists() and outside.unlink())
        for bad in ("../outside.bin", "bootloader/../../outside.bin", str(outside), "/etc/passwd",
                    "C:/Windows/win.ini", "\\\\server\\share\\x.bin"):
            with self.subTest(path=bad):
                self.make_build(files={"0x10000": bad})
                with self.assertRaises(ImageError):
                    fs.load_build_dir(self.root)

    def test_inner_dotdot_that_stays_inside_is_fine(self):
        self.make_build(files={"0x10000": "bootloader/../app.bin"})
        self.assertEqual(fs.load_build_dir(self.root).parts[0].offset, 0x10000)

    def test_missing_file(self):
        self.make_build(files={"0x10000": "nothere.bin"})
        with self.assertRaises(ImageError) as ctx:
            fs.load_build_dir(self.root)
        self.assertIn("Missing", str(ctx.exception))

    def test_non_hex_offsets(self):
        for bad in ("65536", "10000", "0xZZ", "0x", "-0x10", "", "0x100000000000"):
            with self.subTest(offset=bad):
                self.make_build(files={bad: "app.bin"})
                with self.assertRaises(ImageError):
                    fs.load_build_dir(self.root)

    def test_bad_json_and_structure(self):
        with self.assertRaises(ImageError):                      # no file at all
            fs.load_build_dir(self.root)
        for content in ("{not json", "[]", '{"flash_files": {}}', '{"flash_files": []}'):
            with self.subTest(content=content):
                self.write("flasher_args.json", content.encode())
                with self.assertRaises(ImageError):
                    fs.load_build_dir(self.root)

    def test_chip_declared_in_json_must_agree_with_headers(self):
        self.make_build(extra_chip="esp32c3", chip_id=9)
        with self.assertRaises(ImageError) as ctx:
            fs.load_build_dir(self.root)
        self.assertIn("more than one chip", str(ctx.exception))

    def test_too_many_parts(self):
        self.make_build()
        files = {f"{0x1000 * (i + 1):#x}": "app.bin" for i in range(17)}
        self.write("flasher_args.json", json.dumps({"flash_files": files}).encode())
        with self.assertRaises(ImageError):
            fs.load_build_dir(self.root)

    def test_invalid_image_inside_build(self):
        self.make_build()
        self.write("app.bin", b"\x00" * 100)
        args = json.loads((self.root / "flasher_args.json").read_text())
        args["flash_files"] = {"0x10000": "app.bin"}
        args["app"] = {"offset": "0x10000", "file": "app.bin"}
        (self.root / "flasher_args.json").write_text(json.dumps(args))
        with self.assertRaises(ImageError):
            fs.load_build_dir(self.root)


class ValidatePlanTest(unittest.TestCase):
    def test_ok(self):
        p = plan(part(0, 0x8000, "bootloader"), part(0x10000, 1 * MB, "app"))
        self.assertEqual(fs.validate_plan(p, "esp32s3", 4 * MB), [])

    def test_chip_mismatch_is_blocking(self):
        errors = fs.validate_plan(plan(part(0, 4096), target="esp32c3"), "esp32s3", 4 * MB)
        self.assertEqual(len(errors), 1)
        self.assertIn("ESP32-C3", errors[0])
        self.assertIn("ESP32-S3", errors[0])

    def test_unknown_header_chip_is_blocking_but_data_only_plans_are_fine(self):
        self.assertTrue(fs.validate_plan(plan(part(0, 4096), target=None), "esp32", 4 * MB))
        data_only = plan(part(0x200000, 4096, "data"), target=None)
        self.assertEqual(fs.validate_plan(data_only, "esp32", 4 * MB), [])

    def test_part_beyond_flash(self):
        errors = fs.validate_plan(plan(part(0x300000, 2 * MB)), "esp32s3", 4 * MB)
        self.assertTrue(any("beyond" in e for e in errors), errors)
        self.assertEqual(fs.validate_plan(plan(part(0x300000, 2 * MB)), "esp32s3", None), [])   # size unknown

    def test_overlap(self):
        errors = fs.validate_plan(plan(part(0, 0x20000, name="a.bin"), part(0x10000, 0x1000, name="b.bin")),
                                  "esp32s3", 4 * MB)
        self.assertTrue(any("a.bin overlaps b.bin" in e for e in errors), errors)

    def test_adjacent_parts_do_not_overlap(self):
        self.assertEqual(fs.validate_plan(plan(part(0, 0x1000), part(0x1000, 0x1000)), "esp32s3", None), [])

    def test_alignment(self):
        errors = fs.validate_plan(plan(part(0x10800, 100)), "esp32s3", None)
        self.assertTrue(any("aligned" in e for e in errors), errors)
        # the classic ESP32 bootloader at 0x1000 is aligned to 4 KiB
        self.assertEqual(fs.validate_plan(plan(part(0x1000, 100, "bootloader"), target="esp32"), "esp32", None), [])

    def test_size_limits(self):
        errors = fs.validate_plan(plan(part(0, 17 * MB)), "esp32s3", None)
        self.assertTrue(any("16 MiB" in e for e in errors), errors)
        two = plan(part(0, 9 * MB), part(0x900000, 9 * MB))
        self.assertTrue(any("in total" in e for e in fs.validate_plan(two, "esp32s3", None)))

    def test_too_many_and_empty(self):
        many = plan(*[part(i * 0x1000, 0x1000) for i in range(17)])
        self.assertTrue(any("Too many" in e for e in fs.validate_plan(many, "esp32s3", None)))
        self.assertTrue(fs.validate_plan(plan(), "esp32s3", None))


class WarningsTest(unittest.TestCase):
    def test_flash_size_mismatch(self):
        p = plan(part(0, 4096, "image"), flash_size="4MB")
        warnings = fs.plan_warnings(p, "esp32s3", 8 * MB)
        self.assertTrue(any("4MB" in w and "8MB" in w for w in warnings), warnings)
        self.assertEqual(fs.plan_warnings(p, "esp32s3", 4 * MB), [])

    def test_missing_bootloader_with_erase(self):
        app_only = plan(part(0x10000, 4096, "app"))
        self.assertTrue(any("no bootloader" in w for w in fs.plan_warnings(app_only, "esp32s3", None, erase=True)))
        self.assertEqual(fs.plan_warnings(app_only, "esp32s3", None, erase=False), [])

    def test_merged_image_covers_the_bootloader_offset(self):
        merged = plan(part(0, 0x200000, "image"), target="esp32")
        self.assertEqual(fs.plan_warnings(merged, "esp32", None), [])

    def test_bootloader_at_unusual_offset(self):
        p = plan(part(0x1000, 4096, "bootloader"), part(0, 100, "data"))
        self.assertTrue(any("normally boots" in w for w in fs.plan_warnings(p, "esp32s3", None)))


class VerifyFilesTest(TempDirCase):
    def test_detects_modification_and_removal(self):
        path = self.write("a.bin", build_image(0))
        good = fs.load_single_bin(path, offset=0x1000)
        self.assertEqual(fs.verify_plan_files(good), [])
        path.write_bytes(build_image(0, payload=65))
        self.assertTrue(fs.verify_plan_files(good))
        path.unlink()
        self.assertTrue(any("can no longer be read" in e for e in fs.verify_plan_files(good)))


class CatalogPlanTest(TempDirCase):
    def test_catalog_plan(self):
        path = self.write("fw.bin", b"micropython image" * 100)
        with mock.patch.object(fs.firmware, "download_fw", return_value=str(path)):
            result = fs.catalog_plan("esp32s2")
        self.assertEqual(result.source, "catalog")
        self.assertEqual(result.name, "MicroPython v1.24.0")
        self.assertEqual(result.target_chip, "esp32s2")
        self.assertEqual(result.parts[0].offset, 0x1000)
        self.assertEqual(result.verification, "tofu-sha256")
        pinned = dataclasses.replace(fs.firmware.CATALOG["esp32"], sha256=fs.firmware.sha256_file(path))
        with mock.patch.object(fs.firmware, "download_fw", return_value=str(path)),              mock.patch.dict(fs.firmware.CATALOG, {"esp32": pinned}):
            self.assertEqual(fs.catalog_plan("esp32").verification, "pinned-sha256")
            self.assertIsNone(fs.catalog_plan("esp32c6"))
        with mock.patch.object(fs.firmware, "download_fw", return_value=None):
            self.assertIsNone(fs.catalog_plan("esp32"))

    def test_catalog_plan_rejects_a_file_that_no_longer_matches_the_pin(self):
        # download_fw verified the file, then it changed before the plan read it (TOCTOU).
        path = self.write("fw.bin", b"tampered after verification")
        log = []
        with mock.patch.object(fs.firmware, "download_fw", return_value=str(path)):
            self.assertIsNone(fs.catalog_plan("esp32", log.append))
        self.assertTrue(any("changed after verification" in line for line in log), log)


if __name__ == "__main__":
    unittest.main()
