"""Serial port allowlist and enumeration."""

import types
import unittest
from unittest import mock

from tests.helpers import ROOT  # noqa: F401

from app import ports


class PortAllowlistTest(unittest.TestCase):
    def test_valid_names(self):
        for name in ("COM1", "COM3", "COM12", "COM255", "/dev/ttyUSB0", "/dev/ttyACM1", "/dev/tty.usbserial-0001",
                     "/dev/cu.usbserial-0001", "/dev/cu.SLAB_USBtoUART", "/dev/ttyS0"):
            with self.subTest(name=name):
                self.assertTrue(ports.is_valid_port(name))

    def test_invalid_names(self):
        for name in ("", "COM", "COM1234", "com3", "COM3 --after no-reset", "COM3;calc", "COM3\n", "-p",
                     "--port", "/dev/sda", "/dev/tty", "/dev/ttyUSB0 x", "../dev/ttyUSB0", "/dev/cu.", "C:\\x",
                     "COM3\x00", None, 3, b"COM3", ["COM3"]):
            with self.subTest(name=name):
                self.assertFalse(ports.is_valid_port(name))

    def test_list_ports_adds_usb_fields(self):
        fake = types.SimpleNamespace(device="COM7", description="USB Serial", hwid="USB VID:PID=10C4:EA60",
                                     vid=0x10C4, pid=0xEA60, serial_number="0001", manufacturer="Silicon Labs")
        bare = types.SimpleNamespace(device="COM1", description="n/a", hwid="n/a")
        with mock.patch("serial.tools.list_ports.comports", return_value=[fake, bare]):
            result = ports.list_ports()
        self.assertEqual(result[0], {"device": "COM7", "description": "USB Serial", "hwid": "USB VID:PID=10C4:EA60",
                                     "vid": 0x10C4, "pid": 0xEA60, "serial_number": "0001",
                                     "manufacturer": "Silicon Labs"})
        self.assertIsNone(result[1]["vid"])

    def test_flasher_detect_ports_delegates(self):
        from app import flasher

        with mock.patch.object(ports, "list_ports", return_value=[{"device": "COM2"}]):
            self.assertEqual(flasher.detect_ports(), [{"device": "COM2"}])


if __name__ == "__main__":
    unittest.main()
