"""The helper process: marker protocol, error classification, real esptool invocation."""

import io
import subprocess
import sys
import threading
import time
import unittest
from contextlib import redirect_stdout
from unittest import mock

from tests.helpers import ROOT  # noqa: F401

from app import esptool_helper, toolchain

PORT_MISSING = "Could not open COM7, the port is busy or doesn't exist.\n(FileNotFoundError(2))"
PORT_BUSY = "Could not open COM7, the port is busy or doesn't exist.\n(PermissionError(13, 'Access is denied.'))"
# Real message captured on a Spanish Windows with COM3 held by another process (hardware run)
PORT_BUSY_ES = ("Could not open COM3, the port is busy or doesn't exist.\n"
                "(could not open port 'COM3': PermissionError(13, 'Acceso denegado.', None, 5))\n")


class MarkerLoggerTest(unittest.TestCase):
    def test_progress_markers_from_esptool_logger(self):
        """Installing the marker logger makes esptool's own progress_bar emit @@PROGRESS."""
        from esptool.logger import log

        original_class = log.__class__
        buffer = io.StringIO()
        try:
            esptool_helper._install_marker_logger()
            with redirect_stdout(buffer):
                total = 1000
                for sent in (0, 100, 105, 500, 1000):
                    log.progress_bar(sent, total, prefix="Writing at 0x00010000 ",
                                     suffix=f" {sent}/{total} bytes...")
                log.progress_bar(3, 10, prefix="Reading from 0x0 ", suffix="")   # not a write: no marker
        finally:
            log.__class__ = original_class

        markers = [line for line in buffer.getvalue().splitlines() if line.startswith("@@PROGRESS")]
        self.assertEqual(markers, ["@@PROGRESS 0", "@@PROGRESS 10", "@@PROGRESS 50", "@@PROGRESS 100"])
        # Human-readable progress lines are still printed (one per call, no ANSI overwriting)
        self.assertIn("Writing at 0x00010000 [", buffer.getvalue())
        self.assertNotIn("\x1b[", buffer.getvalue())

    def test_classify_fatal_messages(self):
        c = esptool_helper._classify_fatal
        self.assertEqual(c(PORT_MISSING), "PORT")
        self.assertEqual(c(PORT_BUSY), "PORT_BUSY")
        self.assertEqual(c(PORT_BUSY_ES), "PORT_BUSY")
        self.assertEqual(c("Failed to connect to ESP32: No serial data received."), "NO_RESPONSE")
        self.assertEqual(c("Unexpected chip magic value 0x1. Failed to autodetect chip type."), "UNKNOWN_CHIP")
        self.assertEqual(c("Packet content transfer stopped"), "FATAL")

    def test_usage_errors(self):
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            self.assertEqual(esptool_helper.main([]), esptool_helper.EXIT_USAGE)
            self.assertEqual(esptool_helper.main(["bogus"]), esptool_helper.EXIT_USAGE)
            self.assertEqual(esptool_helper.main(["chip-id"]), esptool_helper.EXIT_USAGE)
        self.assertEqual(buffer.getvalue().count("@@ERROR INTERNAL"), 3)


class FakeEsp:
    """Stands in for esptool's ESPLoader: any attribute can be made to fail."""

    CHIP_NAME = "ESP32"

    def __init__(self, fail=(), flash_id=0x1640EF):
        self.fail = set(fail)
        self._flash_id = flash_id

    def _maybe(self, name, value):
        if name in self.fail:
            raise RuntimeError(f"{name} failed")
        return value

    def read_mac(self, mac_type):
        assert mac_type == "BASE_MAC"
        return self._maybe("read_mac", (0xAA, 0xBB, 0xCC, 0x00, 0x11, 0x02))

    def get_chip_description(self):
        return self._maybe("get_chip_description", "ESP32-D0WD-V3 (revision v3.1)")

    def get_major_chip_version(self):
        return self._maybe("get_major_chip_version", 3)

    def get_minor_chip_version(self):
        return 1

    def get_chip_features(self):
        return self._maybe("get_chip_features", ["Wi-Fi", "BT", "Dual Core"])

    def get_crystal_freq(self):
        return self._maybe("get_crystal_freq", 40)

    def flash_id(self):
        return self._maybe("flash_id", self._flash_id)

    def detected_flash_size(self):
        """What esptool.cmds.detect_flash_size returns for this fake (see ChipInfoTest.setUp)."""
        return self._maybe("flash_id", "4MB")


class ChipInfoTest(unittest.TestCase):
    def setUp(self):
        # The helper reads the flash size through esptool's own attach_flash + detect_flash_size.
        self.calls = []
        attach = mock.patch("esptool.cmds.attach_flash", side_effect=lambda esp: self.calls.append("attach"))
        detect = mock.patch("esptool.cmds.detect_flash_size",
                            side_effect=lambda esp: (self.calls.append("detect"), esp.detected_flash_size())[1])
        attach.start()
        detect.start()
        self.addCleanup(attach.stop)
        self.addCleanup(detect.stop)

    def test_all_fields(self):
        info = dict(esptool_helper._collect_chip_info(FakeEsp()))
        self.assertEqual(info["@@MAC"], "aa:bb:cc:00:11:02")
        self.assertEqual(info["@@REVISION"], "v3.1")
        self.assertEqual(info["@@FEATURES"], "Wi-Fi,BT,Dual Core")
        self.assertEqual(info["@@CRYSTAL"], "40MHz")
        self.assertEqual(info["@@FLASH_SIZE"], "4MB")
        self.assertEqual(info["@@DESCRIPTION"], "ESP32-D0WD-V3 (revision v3.1)")

    def test_each_field_fails_independently(self):
        for failing in ("read_mac", "get_chip_description", "get_major_chip_version",
                        "get_chip_features", "get_crystal_freq", "flash_id"):
            with self.subTest(failing=failing):
                info = dict(esptool_helper._collect_chip_info(FakeEsp(fail=[failing])))
                self.assertEqual(len(info), 5)

    def test_flash_is_attached_before_its_size_is_read(self):
        # In ROM mode the SPI flash must be attached first, or the JEDEC id can be garbage.
        self.assertEqual(esptool_helper._read_flash_size(FakeEsp()), "4MB")
        self.assertEqual(self.calls, ["attach", "detect"])

    def test_run_chip_id_emits_markers_and_survives_reset_failure(self):
        esp = FakeEsp()
        esp.hard_reset = mock.Mock(side_effect=RuntimeError("no reset"))
        esp._port = mock.Mock()
        buffer = io.StringIO()
        with mock.patch("esptool.cmds.detect_chip", return_value=esp), redirect_stdout(buffer):
            code = esptool_helper.main(["chip-id", "--port", "COM3"])
        lines = buffer.getvalue().splitlines()
        self.assertEqual(code, esptool_helper.EXIT_OK)
        self.assertEqual(lines[0], "@@CHIP ESP32")
        self.assertIn("@@MAC aa:bb:cc:00:11:02", lines)
        self.assertIn("@@FLASH_SIZE 4MB", lines)
        esp._port.close.assert_called_once()

    def test_markers_parse_back_through_detect_chip(self):
        from app import detect_chip

        esp = FakeEsp()
        esp.hard_reset = mock.Mock()
        esp._port = mock.Mock()
        buffer = io.StringIO()
        with mock.patch("esptool.cmds.detect_chip", return_value=esp), redirect_stdout(buffer):
            esptool_helper.main(["chip-id", "--port", "COM3"])
        result = detect_chip.classify(buffer.getvalue())
        self.assertEqual((result.chip, result.mac, result.flash_size), ("esp32", "aa:bb:cc:00:11:02", 4 * 1024 * 1024))
        self.assertEqual(result.features, ("Wi-Fi", "BT", "Dual Core"))


class HelperProcessTest(unittest.TestCase):
    """Runs the real helper as a subprocess exactly like the application does."""

    def test_version_mode(self):
        lines = []
        result = toolchain.run_helper(["version"], lines.append, timeout=60)
        self.assertTrue(result.ok, result)
        self.assertTrue(any(line.startswith("esptool ") for line in lines), lines)

    def test_chip_id_missing_port_reports_port_error(self):
        lines = []
        result = toolchain.run_helper(["chip-id", "--port", "COM253"], lines.append, timeout=60)
        self.assertFalse(result.ok)
        self.assertEqual(result.returncode, esptool_helper.EXIT_FATAL)
        self.assertEqual(result.error_kind, "PORT")
        self.assertIn("COM253", result.error_message)

    def test_run_mode_uses_new_command_names(self):
        """`erase-flash` reaches esptool (it fails on the port, not on the command)."""
        lines = []
        result = toolchain.run_helper(["run", "--chip", "esp32", "--port", "COM253", "erase-flash"],
                                      lines.append, timeout=60)
        self.assertEqual(result.error_kind, "PORT")
        self.assertTrue(any(line.startswith("esptool v") for line in lines), lines)
        self.assertFalse(any("Deprecated" in line for line in lines), lines)

    def test_timeout_kills_the_child(self):
        # Use a plain Python sleep through the same launch path to simulate a hung helper.
        cmd = [sys.executable, "-c", "import time; print('x', flush=True); time.sleep(30)"]
        with mock.patch.object(toolchain, "helper_command", return_value=cmd):
            result = toolchain.run_helper(["version"], timeout=1.5)
        self.assertEqual(result.error_kind, "TIMEOUT")
        self.assertEqual(toolchain.active_count(), 0)

    def test_cancel_kills_a_running_child(self):
        cmd = [sys.executable, "-c", "import time; print('started', flush=True); time.sleep(30)"]
        cancel = threading.Event()
        lines = []

        def on_line(line):
            lines.append(line)
            cancel.set()                       # the "user" presses Stop once the child is running

        started = time.monotonic()
        with mock.patch.object(toolchain, "helper_command", return_value=cmd):
            result = toolchain.run_helper(["version"], on_line, cancel=cancel)
        self.assertLess(time.monotonic() - started, 15)
        self.assertEqual(lines, ["started"])
        self.assertEqual(result.error_kind, "CANCELLED")
        self.assertFalse(result.ok)
        self.assertEqual(toolchain.active_count(), 0)

    def test_cancel_set_from_another_thread(self):
        cmd = [sys.executable, "-c", "import time; time.sleep(30)"]
        cancel = threading.Event()
        threading.Timer(0.5, cancel.set).start()
        with mock.patch.object(toolchain, "helper_command", return_value=cmd):
            result = toolchain.run_helper(["version"], cancel=cancel)
        self.assertEqual(result.error_kind, "CANCELLED")
        self.assertEqual(toolchain.active_count(), 0)

    def test_already_cancelled_never_starts_a_process(self):
        cancel = threading.Event()
        cancel.set()
        with mock.patch.object(toolchain, "helper_command") as command:
            result = toolchain.run_helper(["version"], cancel=cancel)
        command.assert_not_called()
        self.assertEqual(result.error_kind, "CANCELLED")

    def test_unused_cancel_event_does_not_interfere(self):
        cmd = [sys.executable, "-c", "print('ok')"]
        with mock.patch.object(toolchain, "helper_command", return_value=cmd):
            result = toolchain.run_helper(["version"], cancel=threading.Event())
        self.assertTrue(result.ok)

    def test_launch_failure_is_reported_not_raised(self):
        with mock.patch.object(toolchain, "helper_command", return_value=["definitely-not-a-program.exe"]):
            result = toolchain.run_helper(["version"])
        self.assertEqual(result.error_kind, "LAUNCH")
        self.assertIn("helper", result.error_message)

    def test_terminate_all_kills_running_helpers(self):
        cmd = [sys.executable, "-c", "import time; time.sleep(30)"]
        proc = subprocess.Popen(cmd, **toolchain._popen_kwargs())
        with toolchain._active_lock:
            toolchain._active.add(proc)
        toolchain.terminate_all()
        proc.wait(timeout=5)
        proc.stdout.close()
        with toolchain._active_lock:
            toolchain._active.discard(proc)
        self.assertNotEqual(proc.returncode, None)


if __name__ == "__main__":
    unittest.main()
