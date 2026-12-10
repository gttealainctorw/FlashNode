"""Formatting of board details for display (pure functions, no widgets)."""

# USB vendor id -> bridge / device family shown on the device row
USB_BRIDGES = {
    0x10C4: "CP210x",       # Silicon Labs
    0x1A86: "CH340",        # WCH
    0x0403: "FTDI",
    0x303A: "Native USB",   # Espressif built-in USB
}


def usb_bridge_name(vid: int | None) -> str:
    """Name of the USB-serial bridge for a vendor id; "" when unknown."""
    return USB_BRIDGES.get(vid, "") if isinstance(vid, int) else ""


def format_flash_size(size: int | None) -> str:
    """Bytes -> "4 MB" / "512 KB"; "" when unknown."""
    if not size or size <= 0:
        return ""
    if size >= 1024 * 1024:
        value = size / (1024 * 1024)
        return f"{value:g} MB" if value == int(value) else f"{value:.1f} MB"
    return f"{size // 1024} KB"


def short_mac(mac: str) -> str:
    """Last three bytes of a MAC, upper case: ``aa:bb:cc:dd:ee:ff`` -> ``DD:EE:FF``."""
    parts = [p for p in (mac or "").upper().split(":") if p]
    return ":".join(parts[-3:]) if len(parts) >= 3 else ""


def format_bytes(size: int) -> str:
    """Human size for a firmware file: "1.2 MB", "340 KB", "812 B"."""
    if size >= 1024 * 1024:
        return f"{size / (1024 * 1024):.2f} MB"
    if size >= 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size} B"


def board_line(usb: str, flash_size: int | None, mac: str, fallback: str = "") -> str:
    """Secondary row text, e.g. ``CP210x · 4 MB · MAC …DD:EE:FF``; `fallback` when nothing is known."""
    parts = []
    if usb:
        parts.append(usb)
    size = format_flash_size(flash_size)
    if size:
        parts.append(size)
    tail = short_mac(mac)
    if tail:
        parts.append(f"MAC …{tail}")
    return " · ".join(parts) if parts else fallback


def board_tooltip(port: str, description: str, mac: str, flash_size: int | None, revision: str = "",
                  features: tuple[str, ...] = (), crystal: str = "", usb: str = "") -> str:
    """Multi-line tooltip with everything known about the board."""
    lines = [port]
    if description:
        lines.append(description)
    if usb:
        lines.append(f"USB bridge: {usb}")
    if mac:
        lines.append(f"MAC: {mac.upper()}")
    if flash_size:
        lines.append(f"Flash: {format_flash_size(flash_size)}")
    if revision:
        lines.append(f"Revision: {revision}")
    if crystal:
        lines.append(f"Crystal: {crystal}")
    if features:
        lines.append("Features: " + ", ".join(features))
    return "\n".join(lines)
