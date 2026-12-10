"""Settings persistence: validation, atomic writes, corruption tolerance."""

import json
import os
import tempfile
import unittest
from dataclasses import asdict
from pathlib import Path
from unittest import mock

from tests.helpers import ROOT  # noqa: F401

from app import settings


class SettingsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "sub" / "settings.json"

    def test_defaults_when_missing(self):
        self.assertEqual(settings.load(self.path), settings.Settings())
        self.assertEqual(settings.Settings().baud, 115200)
        self.assertEqual(settings.Settings().language, "en")

    def test_round_trip(self):
        value = settings.Settings(baud=921600, erase_before_write=False, firmware_source="custom",
                                  custom_path="C:/fw/app.bin", custom_offset=0x10000, backup_before_flash=True,
                                  workshop_mode=True, theme="light", language="es")
        self.assertTrue(settings.save(value, self.path))
        self.assertEqual(settings.load(self.path), value)
        self.assertEqual(os.listdir(self.path.parent), ["settings.json"])      # no temp file left behind

    def test_corrupt_json_gives_defaults(self):
        self.path.parent.mkdir(parents=True)
        for content in (b"{broken", b"", b"\xff\xfe\x00", b"[1,2,3]", b"null", b'"text"', b"[" * 100000):
            with self.subTest(content=content[:10]):
                self.path.write_bytes(content)
                self.assertEqual(settings.load(self.path), settings.Settings())

    def test_invalid_fields_fall_back_individually(self):
        self.path.parent.mkdir(parents=True)
        self.path.write_text(json.dumps({
            "baud": 12345, "erase_before_write": "yes", "firmware_source": "web", "custom_path": 5,
            "custom_offset": -1, "backup_before_flash": True, "workshop_mode": 1, "theme": ["dark"],
            "language": "es", "unknown": "ignored"}))
        loaded = settings.load(self.path)
        defaults = settings.Settings()
        self.assertEqual(loaded.baud, defaults.baud)
        self.assertEqual(loaded.erase_before_write, defaults.erase_before_write)
        self.assertEqual(loaded.firmware_source, "catalog")
        self.assertEqual(loaded.custom_path, "")
        self.assertIsNone(loaded.custom_offset)
        self.assertTrue(loaded.backup_before_flash)       # the valid ones survive
        self.assertFalse(loaded.workshop_mode)            # 1 is not a bool
        self.assertEqual(loaded.theme, "dark")
        self.assertEqual(loaded.language, "es")

    def test_baud_bool_and_allowed_values(self):
        for baud in (115200, 230400, 460800, 921600):
            self.assertEqual(settings.from_dict({"baud": baud}).baud, baud)
        self.assertEqual(settings.from_dict({"baud": True}).baud, 115200)
        self.assertEqual(settings.from_dict({"baud": "460800"}).baud, 115200)
        self.assertEqual(settings.from_dict({"theme": "light"}).theme, "light")
        self.assertEqual(settings.from_dict({"custom_offset": 0}).custom_offset, 0)
        self.assertIsNone(settings.from_dict({"custom_offset": 2 ** 40}).custom_offset)

    def test_save_sanitises_invalid_values(self):
        bad = settings.Settings(baud=1, theme="neon")
        settings.save(bad, self.path)
        loaded = settings.load(self.path)
        self.assertEqual(loaded.baud, 115200)
        self.assertEqual(loaded.theme, "dark")

    def test_save_failure_is_reported_not_raised(self):
        with mock.patch("os.replace", side_effect=PermissionError("locked")):
            self.assertFalse(settings.save(settings.Settings(), self.path))
        self.assertFalse(self.path.exists())
        self.assertEqual(os.listdir(self.path.parent), [])

    def test_failed_save_keeps_previous_file(self):
        settings.save(settings.Settings(baud=460800), self.path)
        with mock.patch("os.replace", side_effect=OSError("disk")):
            settings.save(settings.Settings(baud=921600), self.path)
        self.assertEqual(settings.load(self.path).baud, 460800)

    def test_default_location_is_user_data_dir(self):
        with mock.patch.object(settings, "user_data_dir", return_value=Path(self.tmp.name)):
            self.assertEqual(settings.settings_path(), Path(self.tmp.name) / "settings.json")
            settings.save(settings.Settings(theme="light"))
            self.assertEqual(settings.load().theme, "light")


if __name__ == "__main__":
    unittest.main()
