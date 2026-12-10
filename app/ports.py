"""Serial port names: allowlist validation and enumeration.

Port names end up as arguments of the esptool helper, so only well-formed
device names are accepted: ``COM3``, ``/dev/ttyUSB0``, ``/dev/cu.usbserial-0001``.
"""

import re

_PORT_RE = re.compile(
    r"^(?:COM\d{1,3}"
    r"|/dev/tty[A-Za-z0-9._-]+"
    r"|/dev/cu\.[A-Za-z0-9._-]+)$"
)


def is_valid_port(name: object) -> bool:
    """True when ``name`` is an acceptable serial device name."""
    return isinstance(name, str) and _PORT_RE.fullmatch(name) is not None


def invalid_port_message(name: object) -> str:
    return f"Invalid serial port name: {str(name)[:40]!r}"


def list_ports() -> list[dict]:
    """Serial ports as dicts: device, description, hwid plus vid/pid/serial_number/manufacturer."""
    import serial.tools.list_ports

    detected = []
    for p in serial.tools.list_ports.comports():
        detected.append({
            "device": p.device,
            "description": p.description,
            "hwid": p.hwid,
            "vid": getattr(p, "vid", None),
            "pid": getattr(p, "pid", None),
            "serial_number": getattr(p, "serial_number", None),
            "manufacturer": getattr(p, "manufacturer", None),
        })
    return detected
