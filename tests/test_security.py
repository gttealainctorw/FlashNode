"""Process hardening never exits or raises."""

import os
import sys
import unittest
from unittest import mock

from tests.helpers import ROOT  # noqa: F401

from app import security


class HardenProcessTest(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch("builtins.print")
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_check_is_an_alias_and_never_exits(self):
        with mock.patch.object(sys, "argv", ["renamed-app.exe"]), mock.patch.object(sys, "frozen", True, create=True):
            warnings = security.check()
        self.assertTrue(any("renamed-app.exe" in w for w in warnings), warnings)

    def test_known_name_gives_no_name_warning(self):
        with mock.patch.object(sys, "argv", ["FlashNode.exe"]), mock.patch.object(sys, "frozen", True, create=True):
            self.assertFalse(any("Unexpected" in w for w in security.harden_process()))

    def test_dll_calls_failing_is_not_fatal(self):
        with mock.patch.object(security, "_harden_dll_search", side_effect=OSError("no")), \
             mock.patch.object(sys, "platform", "win32"):
            self.assertIsInstance(security.harden_process(), list)

    def test_dll_search_is_restricted_on_windows(self):
        kernel32 = mock.MagicMock()
        with mock.patch.object(sys, "platform", "win32"),              mock.patch("ctypes.WinDLL", create=True, return_value=kernel32):
            self.assertTrue(security._harden_dll_search())
        kernel32.SetDefaultDllDirectories.assert_called_once_with(0x1000)
        # SetDllDirectoryW would replace the folder the PyInstaller bootloader registered.
        kernel32.SetDllDirectoryW.assert_not_called()

    def test_frozen_bundle_folder_stays_searchable(self):
        kernel32 = mock.MagicMock()
        bundle = os.path.dirname(os.path.abspath(__file__))
        with mock.patch.object(sys, "platform", "win32"),              mock.patch.object(sys, "_MEIPASS", bundle, create=True),              mock.patch("ctypes.WinDLL", create=True, return_value=kernel32):
            self.assertTrue(security._harden_dll_search())
        added = [c.args[0] for c in kernel32.AddDllDirectory.call_args_list]
        self.assertIn(os.path.normpath(bundle), added)
        # Folders are registered before the default search is restricted.
        names = [c[0] for c in kernel32.method_calls]
        self.assertLess(names.index("AddDllDirectory"), names.index("SetDefaultDllDirectories"))

    def test_dll_failure_returns_false(self):
        with mock.patch.object(sys, "platform", "win32"),              mock.patch("ctypes.WinDLL", create=True, side_effect=OSError("nope")):
            self.assertFalse(security._harden_dll_search())

    def test_non_windows_is_a_noop(self):
        with mock.patch.object(sys, "platform", "linux"):
            self.assertFalse(security._harden_dll_search())


if __name__ == "__main__":
    unittest.main()
