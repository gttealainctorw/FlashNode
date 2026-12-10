"""flash(): the detect → firmware → erase → write sequence over a replayed helper."""

import dataclasses
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from tests.helpers import fixture
from tests.imagegen import build_image

from app import firmware, firmware_source as fs
from app import flasher, toolchain
from app.detect_chip import DetectionResult


class ReplayHelper:
    """Stands in for toolchain.run_helper: replays fixture output per helper mode.

    ``erase``/``write``/``read`` are a fixture name or a list of names consumed one per call.
    """

    def __init__(self, erase="erase_flash_success.txt", write="write_flash_success.txt",
                 read="erase_flash_success.txt", read_creates_file=True, on_call=None):
        self.script = {"erase": self._seq(erase), "write": self._seq(write), "read": self._seq(read)}
        self.read_creates_file = read_creates_file
        self.on_call = on_call
        self.calls: list[list[str]] = []
        self.cancels: list = []

    @staticmethod
    def _seq(value):
        return list(value) if isinstance(value, (list, tuple)) else [value]

    def __call__(self, args, on_line=None, timeout=None, cancel=None):
        self.calls.append(list(args))
        self.cancels.append(cancel)
        if self.on_call:
            self.on_call(args)
        kind = "erase" if "erase-flash" in args else "read" if "read-flash" in args else "write"
        queue = self.script[kind]
        name = queue.pop(0) if len(queue) > 1 else queue[0]
        if kind == "read" and self.read_creates_file:
            Path(args[-1]).write_bytes(b"\xFF" * 64)
        result = toolchain.HelperResult(returncode=0)
        for line in fixture(name).splitlines():
            if not line.strip():
                continue
            toolchain._interpret_marker(line, result)
            if on_line:
                on_line(line)
        if result.error_kind:
            result.returncode = 2
        return result


class FlashSequenceTest(unittest.TestCase):
    def run_flash(self, port="COM3", chip="esp32", replay=None, fw="C:/fw/esp32.bin"):
        replay = replay or ReplayHelper()
        log: list[str] = []
        with mock.patch.object(flasher, "detect_chip", return_value=DetectionResult(chip)), \
             mock.patch.object(flasher, "download_fw", return_value=fw), \
             mock.patch.object(toolchain, "run_helper", side_effect=replay):
            ok = flasher.flash(port, log.append)
        return ok, log, replay

    def test_success_emits_progress_protocol_and_uses_new_commands(self):
        ok, log, replay = self.run_flash()
        self.assertTrue(ok)
        progress = [int(l.split("[PROGRESS]")[1]) for l in log if "[PROGRESS]" in l]
        self.assertEqual(progress, [0, 9, 49, 100])
        self.assertEqual(progress, sorted(progress))            # never goes backwards
        self.assertIn("[OK] Flash erased.", log)
        self.assertTrue(any(l.startswith("[✓] COM3 flashed successfully (esp32)") for l in log))
        # helper invocations: erase then write, no shell, hyphenated commands, ESP32 offset 0x1000
        self.assertEqual(replay.calls[0], ["run", "--chip", "esp32", "--port", "COM3", "erase-flash"])
        self.assertEqual(replay.calls[1][:7], ["run", "--chip", "esp32", "--port", "COM3", "write-flash", "-z"])
        self.assertEqual(replay.calls[1][7], "0x1000")
        self.assertEqual(replay.calls[1][8], "C:/fw/esp32.bin")
        # marker lines never leak into the log
        self.assertFalse(any(l.startswith("@@") for l in log))

    def test_offsets_per_chip(self):
        for chip, offset in (("esp32", "0x1000"), ("esp32s3", "0x0"), ("esp32c3", "0x0"), ("esp32s2", "0x1000")):
            with self.subTest(chip=chip):
                _, _, replay = self.run_flash(chip=chip, fw=f"{chip}.bin")
                self.assertEqual(replay.calls[1][7], offset)

    def test_write_failure_is_reported(self):
        ok, log, _ = self.run_flash(replay=ReplayHelper(write="write_flash_failure.txt"))
        self.assertFalse(ok)
        self.assertTrue(any("[ERROR] Packet content transfer stopped" in l for l in log), log)
        self.assertTrue(any(l.startswith("[ERROR] Flash write failed") for l in log), log)
        progress = [int(l.split("[PROGRESS]")[1]) for l in log if "[PROGRESS]" in l]
        self.assertEqual(progress, [0, 23])

    def test_erase_failure_stops_before_write(self):
        replay = ReplayHelper(erase="port_busy.txt")
        ok, log, replay = self.run_flash(replay=replay)
        self.assertFalse(ok)
        self.assertEqual(len(replay.calls), 1)
        self.assertTrue(any(l.startswith("[ERROR] Erase failed") for l in log), log)

    def test_detection_failure(self):
        log = []
        with mock.patch.object(flasher, "detect_chip", return_value=DetectionResult(None, "NO_RESPONSE", "No serial data received.")):
            ok = flasher.flash("COM9", log.append)
        self.assertFalse(ok)
        self.assertTrue(any("Could not detect chip on COM9: No response" in l for l in log), log)

    def test_unsupported_chip_never_reaches_esptool(self):
        replay = ReplayHelper()
        log = []
        with mock.patch.object(flasher, "detect_chip", return_value=DetectionResult("esp32c6")), \
             mock.patch.object(flasher, "download_fw") as download, \
             mock.patch.object(toolchain, "run_helper", side_effect=replay):
            ok = flasher.flash("COM5", log.append)
        self.assertFalse(ok)
        self.assertTrue(any("ESP32-C6 is not supported" in l for l in log), log)
        download.assert_not_called()
        self.assertEqual(replay.calls, [])

    def test_missing_firmware(self):
        log = []
        with mock.patch.object(flasher, "detect_chip", return_value=DetectionResult("esp32")), \
             mock.patch.object(flasher, "download_fw", return_value=None):
            ok = flasher.flash("COM3", log.append)
        self.assertFalse(ok)
        self.assertIn("[ERROR] Firmware unavailable for esp32.", log)

    def test_unexpected_exception_is_logged_not_raised(self):
        log = []
        with mock.patch.object(flasher, "detect_chip", side_effect=RuntimeError("kaboom")):
            ok = flasher.flash("COM3", log.append)
        self.assertFalse(ok)
        self.assertIn("[FATAL ERROR] kaboom", log)


    def test_invalid_port_is_refused_before_anything_runs(self):
        replay = ReplayHelper()
        log = []
        with mock.patch.object(flasher, "detect_chip") as detect, mock.patch.object(toolchain, "run_helper", side_effect=replay):
            for bad in ("--port x", "COM3;calc", "", "/etc/passwd"):
                self.assertFalse(flasher.flash(bad, log.append))
        detect.assert_not_called()
        self.assertEqual(replay.calls, [])
        self.assertEqual(sum(l.startswith("[ERROR] Invalid serial port") for l in log), 4)

    def test_default_flow_passes_no_baud_and_no_cancel(self):
        _, _, replay = self.run_flash()
        self.assertNotIn("--baud", replay.calls[0])
        self.assertNotIn("--baud", replay.calls[1])
        self.assertEqual(replay.cancels, [None, None])


class OptionsTest(unittest.TestCase):
    """baud, erase, backup and cancel options (catalog flow)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def run_flash(self, replay=None, chip="esp32", detection=None, **kwargs):
        replay = replay or ReplayHelper()
        log: list[str] = []
        with mock.patch.object(flasher, "detect_chip", return_value=detection or DetectionResult(chip)), \
             mock.patch.object(flasher, "download_fw", return_value="fw.bin"), \
             mock.patch.object(toolchain, "run_helper", side_effect=replay):
            ok = flasher.flash("COM3", log.append, **kwargs)
        return ok, log, replay

    def test_baud_is_passed_to_every_command(self):
        ok, _, replay = self.run_flash(baud=921600)
        self.assertTrue(ok)
        self.assertEqual(replay.calls[0], ["run", "--chip", "esp32", "--port", "COM3", "--baud", "921600", "erase-flash"])
        self.assertEqual(replay.calls[1][:8], ["run", "--chip", "esp32", "--port", "COM3", "--baud", "921600", "write-flash"])

    def test_fast_baud_connection_failure_falls_back_once_to_115200(self):
        replay = ReplayHelper(write=["no_response.txt", "write_flash_success.txt"])
        ok, log, replay = self.run_flash(replay, baud=921600)
        self.assertTrue(ok)
        self.assertEqual(len(replay.calls), 3)                      # erase, write(fast), write(115200)
        self.assertIn("115200", replay.calls[2])
        self.assertTrue(any(l.startswith("[WARN]") and "921600" in l and "115200" in l for l in log), log)

    def test_fallback_happens_only_once_and_only_for_connection_errors(self):
        ok, log, replay = self.run_flash(ReplayHelper(write="no_response.txt"), baud=921600)
        self.assertFalse(ok)
        self.assertEqual(len(replay.calls), 3)
        self.assertTrue(any(l.startswith("[ERROR] Flash write failed") for l in log), log)
        # a non-connection failure is not retried
        ok, _, replay = self.run_flash(ReplayHelper(write="write_flash_failure.txt"), baud=921600)
        self.assertFalse(ok)
        self.assertEqual(len(replay.calls), 2)
        # nor is a failure at the safe speed
        ok, _, replay = self.run_flash(ReplayHelper(write="no_response.txt"), baud=115200)
        self.assertEqual(len(replay.calls), 2)

    def test_later_steps_keep_the_fallback_baud(self):
        replay = ReplayHelper(erase=["no_response.txt", "erase_flash_success.txt"])
        ok, _, replay = self.run_flash(replay, baud=460800)
        self.assertTrue(ok)
        self.assertEqual(replay.calls[1][5:7], ["--baud", "115200"])          # erase retry
        self.assertEqual(replay.calls[2][5:7], ["--baud", "115200"])          # write keeps it

    def test_erase_can_be_skipped(self):
        ok, log, replay = self.run_flash(erase=False)
        self.assertTrue(ok)
        self.assertEqual(len(replay.calls), 1)
        self.assertIn("write-flash", replay.calls[0])
        self.assertFalse(any(l.startswith("[INFO] Erasing flash") for l in log))

    def test_backup_runs_before_erase_and_is_saved(self):
        target = str(self.dir / "backup.bin")
        order = []
        replay = ReplayHelper(on_call=lambda args: order.append(args[-4] if "read-flash" in args else
                                                                "erase" if "erase-flash" in args else "write"))
        ok, log, replay = self.run_flash(replay, backup_path=target)
        self.assertTrue(ok)
        self.assertEqual(order[0], "read-flash")
        self.assertEqual(order[1:], ["erase", "write"])
        self.assertEqual(replay.calls[0][-4:-1], ["read-flash", "0", "all"])
        self.assertEqual(replay.calls[0][-1], target + ".part")
        self.assertTrue(Path(target).exists())
        self.assertFalse(Path(target + ".part").exists())
        self.assertTrue(any(l.startswith("[INFO] Backing up flash") for l in log), log)

    def test_failed_backup_aborts_before_erasing(self):
        target = str(self.dir / "backup.bin")
        replay = ReplayHelper(read="no_response.txt", read_creates_file=False)
        ok, log, replay = self.run_flash(replay, backup_path=target)
        self.assertFalse(ok)
        self.assertEqual(len(replay.calls), 1)                       # nothing erased or written
        self.assertTrue(any(l.startswith("[ERROR] Backup failed") and "not modified" in l for l in log), log)
        self.assertFalse(Path(target).exists())

    def test_backup_with_no_data_is_a_failure(self):
        target = str(self.dir / "empty.bin")
        replay = ReplayHelper(read_creates_file=False)
        ok, _, replay = self.run_flash(replay, backup_path=target)
        self.assertFalse(ok)
        self.assertEqual(len(replay.calls), 1)

    def test_backup_folder_must_exist(self):
        ok, log, replay = self.run_flash(backup_path=str(self.dir / "nope" / "b.bin"))
        self.assertFalse(ok)
        self.assertEqual(replay.calls, [])
        self.assertTrue(any("Backup folder does not exist" in l for l in log), log)


class CancelTest(unittest.TestCase):
    def run_flash(self, cancel, replay=None, detection=None):
        replay = replay or ReplayHelper()
        log: list[str] = []
        with mock.patch.object(flasher, "detect_chip", return_value=detection or DetectionResult("esp32")), \
             mock.patch.object(flasher, "download_fw", return_value="fw.bin"), \
             mock.patch.object(toolchain, "run_helper", side_effect=replay):
            ok = flasher.flash("COM3", log.append, cancel=cancel)
        return ok, log, replay

    def test_cancel_already_set(self):
        event = threading.Event()
        event.set()
        ok, log, replay = self.run_flash(event)
        self.assertFalse(ok)
        self.assertEqual(replay.calls, [])
        self.assertIn("[ERROR] Cancelled by user", log)

    def test_cancel_between_steps(self):
        event = threading.Event()
        replay = ReplayHelper(on_call=lambda args: event.set() if "erase-flash" in args else None)
        ok, log, replay = self.run_flash(event, replay)
        self.assertFalse(ok)
        self.assertEqual(len(replay.calls), 1)                       # the write never starts
        self.assertIn("[ERROR] Cancelled by user", log)

    def test_cancel_is_forwarded_to_the_helper(self):
        event = threading.Event()
        _, _, replay = self.run_flash(event)
        self.assertEqual(replay.cancels, [event, event])

    def test_cancelled_helper_result_is_reported_once(self):
        def fake(args, on_line=None, timeout=None, cancel=None):
            return toolchain.HelperResult(returncode=-9, error_kind="CANCELLED", error_message="Cancelled by user")

        log = []
        with mock.patch.object(flasher, "detect_chip", return_value=DetectionResult("esp32")), \
             mock.patch.object(flasher, "download_fw", return_value="fw.bin"), \
             mock.patch.object(toolchain, "run_helper", side_effect=fake):
            ok = flasher.flash("COM3", log.append, cancel=threading.Event())
        self.assertFalse(ok)
        self.assertEqual(log.count("[ERROR] Cancelled by user"), 1)
        self.assertTrue(any(l.startswith("[WARN]") for l in log), log)

    def test_cancelled_detection(self):
        log = []
        with mock.patch.object(flasher, "detect_chip", return_value=DetectionResult(None, "CANCELLED", "Cancelled by user")):
            ok = flasher.flash("COM3", log.append, cancel=threading.Event())
        self.assertFalse(ok)
        self.assertIn("[ERROR] Cancelled by user", log)


class CustomPlanTest(unittest.TestCase):
    """plan_provider flows: validation gates everything that touches the board."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def plan_for(self, chip_id, name="app.bin", **load_kwargs):
        path = self.dir / name
        path.write_bytes(build_image(chip_id, app=True, size_freq=0x20))
        return fs.load_single_bin(path, **load_kwargs)

    def run_flash(self, plan, detection, replay=None, **kwargs):
        replay = replay or ReplayHelper()
        log: list[str] = []
        provider = (lambda chip, cb: plan)
        with mock.patch.object(flasher, "detect_chip", return_value=detection), \
             mock.patch.object(flasher, "download_fw") as download, \
             mock.patch.object(toolchain, "run_helper", side_effect=replay):
            ok = flasher.flash("COM3", log.append, plan_provider=provider, **kwargs)
        download.assert_not_called()
        return ok, log, replay

    def test_custom_plan_writes_every_part_pair(self):
        (self.dir / "bootloader.bin").write_bytes(build_image(9))
        (self.dir / "pt.bin").write_bytes(b"\xAA\x50" + bytes(30))
        (self.dir / "app.bin").write_bytes(build_image(9, app=True))
        parts = tuple(fs.FlashPart(off, str(self.dir / n), (self.dir / n).stat().st_size,
                                   firmware.sha256_file(self.dir / n), label)
                      for off, n, label in ((0, "bootloader.bin", "bootloader"), (0x8000, "pt.bin", "partition-table"),
                                            (0x10000, "app.bin", "app")))
        plan = fs.FirmwarePlan("custom", "build", parts, "esp32s3", "header-checked")
        ok, log, replay = self.run_flash(plan, DetectionResult("esp32s3", flash_size=4 * 1024 * 1024))
        self.assertTrue(ok, log)
        write = replay.calls[-1]
        self.assertEqual(write[write.index("-z") + 1:],
                         ["0x0", str(self.dir / "bootloader.bin"), "0x8000", str(self.dir / "pt.bin"),
                          "0x10000", str(self.dir / "app.bin")])
        self.assertTrue(any(l.startswith("[INFO] Firmware: build") for l in log), log)

    def test_chip_mismatch_never_touches_the_board(self):
        plan = self.plan_for(5)                                      # ESP32-C3 image
        ok, log, replay = self.run_flash(plan, DetectionResult("esp32s3"))
        self.assertFalse(ok)
        self.assertEqual(replay.calls, [])
        self.assertTrue(any(l.startswith("[ERROR] This firmware is for ESP32-C3 but the board is an ESP32-S3") for l in log), log)

    def test_part_beyond_flash_size_is_blocked(self):
        plan = self.plan_for(9, offset=0x400000)
        ok, log, replay = self.run_flash(plan, DetectionResult("esp32s3", flash_size=4 * 1024 * 1024))
        self.assertFalse(ok)
        self.assertEqual(replay.calls, [])
        self.assertTrue(any("beyond" in l for l in log), log)

    def test_file_changed_after_selection_is_blocked(self):
        plan = self.plan_for(9)
        Path(plan.parts[0].path).write_bytes(build_image(9, app=True, payload=80))
        ok, log, replay = self.run_flash(plan, DetectionResult("esp32s3"))
        self.assertFalse(ok)
        self.assertEqual(replay.calls, [])
        self.assertTrue(any("changed after it was selected" in l for l in log), log)

    def test_warnings_are_logged_but_do_not_block(self):
        plan = self.plan_for(9)                                      # app only, header says 4MB
        ok, log, _ = self.run_flash(plan, DetectionResult("esp32s3", flash_size=8 * 1024 * 1024))
        self.assertTrue(ok, log)
        self.assertTrue(any(l.startswith("[WARN]") and "4MB" in l for l in log), log)
        self.assertTrue(any(l.startswith("[WARN]") and "no bootloader" in l for l in log), log)

    def test_custom_plan_can_flash_chips_without_a_micropython_image(self):
        plan = self.plan_for(13)                                     # ESP32-C6: not in the MicroPython catalog
        ok, _, replay = self.run_flash(plan, DetectionResult("esp32c6"))
        self.assertTrue(ok)
        self.assertIn("esp32c6", replay.calls[0])

    def test_provider_returning_none(self):
        ok, log, replay = self.run_flash(None, DetectionResult("esp32"))
        self.assertFalse(ok)
        self.assertEqual(replay.calls, [])
        self.assertIn("[ERROR] Firmware unavailable for esp32.", log)

    def test_catalog_provider_goes_through_the_same_gate(self):
        fw = self.dir / "mp.bin"
        fw.write_bytes(b"micropython" * 50)
        log = []
        replay = ReplayHelper()
        pinned = dataclasses.replace(fs.firmware.CATALOG["esp32"], sha256=fs.firmware.sha256_file(fw))
        with mock.patch.object(flasher, "detect_chip", return_value=DetectionResult("esp32")), \
             mock.patch.object(fs.firmware, "download_fw", return_value=str(fw)), \
             mock.patch.dict(fs.firmware.CATALOG, {"esp32": pinned}), \
             mock.patch.object(toolchain, "run_helper", side_effect=replay):
            ok = flasher.flash("COM3", log.append, plan_provider=fs.catalog_plan, baud=460800)
        self.assertTrue(ok, log)
        self.assertEqual(replay.calls[1][replay.calls[1].index("-z") + 1], "0x1000")

    def test_all_options_together(self):
        plan = self.plan_for(9)
        target = str(self.dir / "full.bin")
        ok, log, replay = self.run_flash(plan, DetectionResult("esp32s3", flash_size=4 * 1024 * 1024),
                                         baud=460800, erase=True, backup_path=target, cancel=threading.Event())
        self.assertTrue(ok, log)
        self.assertEqual([("read-flash" if "read-flash" in c else "erase" if "erase-flash" in c else "write")
                          for c in replay.calls], ["read-flash", "erase", "write"])


class WriteProgressTest(unittest.TestCase):
    """Multi-part writes report one monotonic percentage for the whole job."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def part(self, name, size):
        path = self.dir / name
        path.write_bytes(bytes(size))
        return str(path)

    def test_parts_are_weighted_by_size_and_never_go_back(self):
        parts = [("0x0", self.part("boot.bin", 1000)), ("0x8000", self.part("pt.bin", 1000)),
                 ("0x10000", self.part("app.bin", 8000))]
        out = []
        handler = flasher._write_progress(parts, out.append)
        for line in ["Writing at 0x00000000 [ ] 0%", "[PROGRESS] 0", "[PROGRESS] 100",
                     "Writing at 0x00008000 [ ] 0%", "[PROGRESS] 0", "[PROGRESS] 100",
                     "Writing at 0x00010000 [ ] 0%", "[PROGRESS] 0", "Writing at 0x00012000 [=] 50%",
                     "[PROGRESS] 50", "[PROGRESS] 100"]:
            handler(line)
        values = [int(l.split()[1]) for l in out if l.startswith("[PROGRESS]")]
        self.assertEqual(values, [0, 10, 20, 60, 100])
        self.assertEqual(values, sorted(values))
        self.assertIn("Writing at 0x00012000 [=] 50%", out)     # other lines pass through

    def test_single_part_is_untouched(self):
        out = []
        handler = flasher._write_progress([("0x1000", self.part("fw.bin", 10))], out.append)
        self.assertEqual(handler, out.append)


if __name__ == "__main__":
    unittest.main()
