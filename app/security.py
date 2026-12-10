"""Process hardening. Nothing here is allowed to stop the application."""

import os
import sys

LOAD_LIBRARY_SEARCH_DEFAULT_DIRS = 0x00001000
_KNOWN_NAMES = ("main.py", "flashnode.exe", "flashnode", "python.exe", "python", "pythonw.exe", "-m")


def _harden_dll_search() -> bool:
    """Windows: load DLLs only from the application folder(s) and System32. True when applied.

    ``SetDefaultDllDirectories`` drops the current directory and ``PATH`` from the search
    used by later ``LoadLibrary`` calls. The folders the application itself loads DLLs
    from are registered first with ``AddDllDirectory`` (the PyInstaller bundle folder when
    frozen), because the restricted search ignores ``SetDllDirectory`` -- which is how the
    PyInstaller bootloader registers that folder.
    """
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.AddDllDirectory.argtypes = [ctypes.c_wchar_p]
        kernel32.AddDllDirectory.restype = ctypes.c_void_p
        for folder in _app_dll_dirs():
            kernel32.AddDllDirectory(folder)
        return bool(kernel32.SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_DEFAULT_DIRS))
    except Exception:
        return False


def _app_dll_dirs() -> list[str]:
    """Absolute folders the application's own DLLs live in (bundle and executable folders)."""
    folders = []
    for candidate in (getattr(sys, "_MEIPASS", None), os.path.dirname(sys.executable)):
        if candidate and os.path.isabs(candidate) and os.path.isdir(candidate):
            folder = os.path.normpath(candidate)
            if folder not in folders:
                folders.append(folder)
    return folders


def harden_process() -> list[str]:
    """Apply the available process protections; returns warnings to show (never raises)."""
    warnings: list[str] = []
    try:
        if sys.platform == "win32" and not _harden_dll_search():
            warnings.append("[WARN] Could not restrict the DLL search path.")
        exe_name = os.path.basename(sys.argv[0]).lower() if sys.argv else ""
        if exe_name and exe_name not in _KNOWN_NAMES and getattr(sys, "frozen", False):
            warnings.append(f"[WARN] Unexpected executable name: {exe_name}")
    except Exception:
        pass
    for line in warnings:
        print(line)
    return warnings


def check() -> list[str]:
    """Backward-compatible name used by ``app.main``."""
    return harden_process()
