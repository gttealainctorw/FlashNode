"""Whether the user asked the system for less motion.

On Windows this is "Animation effects" (Settings > Accessibility > Visual
effects), read through SPI_GETCLIENTAREAANIMATION. Blinking LEDs and other
decorative motion stay still when it is off. Anywhere else (or if the call
fails) motion is allowed.
"""

import sys

SPI_GETCLIENTAREAANIMATION = 0x1042


def reduced_motion() -> bool:
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        enabled = ctypes.c_int(1)
        ok = ctypes.windll.user32.SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, ctypes.byref(enabled), 0)
        return bool(ok) and not enabled.value
    except Exception:                   # pragma: no cover - defensive
        return False
