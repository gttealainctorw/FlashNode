"""CSV and log exports."""

import csv
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tests.helpers import ROOT  # noqa: F401

from app import report
from app.report import JobRecord


def record(**overrides):
    base = dict(timestamp="2026-12-10T10:00:00", port="COM3", chip="esp32", mac="aa:bb:cc:dd:ee:ff",
                firmware_name="MicroPython v1.24.0", firmware_sha256="ab" * 32, offset_summary="0x1000",
                baud=460800, result="OK", error="")
    base.update(overrides)
    return JobRecord(**base)


class ReportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def read_rows(self, path):
        with open(path, encoding="utf-8-sig", newline="") as fh:
            return list(csv.reader(fh))

    def test_csv_columns_and_content(self):
        path = self.dir / "r.csv"
        report.write_csv([record(), record(port="COM4", result="ERROR", error="No response")], path)
        rows = self.read_rows(path)
        self.assertEqual(rows[0], ["timestamp", "port", "chip", "mac", "firmware_name", "firmware_sha256",
                                   "offset_summary", "baud", "result", "error"])
        self.assertEqual(rows[1][1:4], ["COM3", "esp32", "aa:bb:cc:dd:ee:ff"])
        self.assertEqual(rows[2][8:], ["ERROR", "No response"])
        self.assertEqual(os.listdir(self.dir), ["r.csv"])

    def test_csv_injection_is_neutralised(self):
        evil = ["=cmd|' /C calc'!A0", "+SUM(1+1)", "-2+3", "@SUM(A1)", "\t=1", "\r=1", "plain", ""]
        path = self.dir / "r.csv"
        report.write_csv([record(firmware_name=v) for v in evil], path)
        cells = [row[4] for row in self.read_rows(path)[1:]]
        for original, cell in zip(evil, cells):
            if original[:1] in ("=", "+", "-", "@", "\t", "\r"):
                self.assertEqual(cell, "'" + original)
            else:
                self.assertEqual(cell, original)

    def test_csv_safe_helper(self):
        self.assertEqual(report.csv_safe(None), "")
        self.assertEqual(report.csv_safe(115200), "115200")
        self.assertEqual(report.csv_safe("=1"), "'=1")

    def test_commas_quotes_and_newlines_round_trip(self):
        path = self.dir / "r.csv"
        report.write_csv([record(error='bad, "quoted"\nsecond line')], path)
        self.assertEqual(self.read_rows(path)[1][9], 'bad, "quoted"\nsecond line')

    def test_failure_is_atomic(self):
        path = self.dir / "r.csv"
        report.write_csv([record()], path)
        with mock.patch("os.replace", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                report.write_csv([record(port="COM9")], path)
        self.assertEqual(self.read_rows(path)[1][1], "COM3")        # old content intact
        self.assertEqual(os.listdir(self.dir), ["r.csv"])           # temp removed

    def test_write_log(self):
        path = self.dir / "log.txt"
        report.write_log(["[INFO] one\n", "[ERROR] dos ñ ✓", "last\r\n"], path)
        self.assertEqual(path.read_bytes().decode("utf-8"), "[INFO] one\n[ERROR] dos ñ ✓\nlast\n")
        self.assertEqual(os.listdir(self.dir), ["log.txt"])

    def test_write_log_failure_cleans_up(self):
        def broken():
            yield "a"
            raise RuntimeError("generator died")

        path = self.dir / "log.txt"
        with self.assertRaises(RuntimeError):
            report.write_log(broken(), path)
        self.assertEqual(os.listdir(self.dir), [])


if __name__ == "__main__":
    unittest.main()
