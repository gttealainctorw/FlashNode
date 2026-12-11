"""Bundled typefaces: IBM Plex Sans (interface) and IBM Plex Mono (data).

The files live in ``app/ui/assets/fonts`` (WOFF, Latin subset, SIL OFL 1.1; the
license texts sit next to them). They are registered with ``QFontDatabase`` at
startup. Loading is best effort: if a file is missing or Qt cannot read it the
stylesheet simply falls through to the system families listed in
``theme.Typography`` (Segoe UI / Cascadia Mono / Consolas ...), so the app never
fails because of a font.
"""

from pathlib import Path

from PySide6.QtGui import QFontDatabase

from app.paths import resource_path

SANS_FAMILY = "IBM Plex Sans"
MONO_FAMILY = "IBM Plex Mono"

FONT_FILES = (
    "ibm-plex-sans-latin-400-normal.woff",
    "ibm-plex-sans-latin-500-normal.woff",
    "ibm-plex-sans-latin-600-normal.woff",
    "ibm-plex-sans-latin-700-normal.woff",
    "ibm-plex-mono-latin-400-normal.woff",
    "ibm-plex-mono-latin-500-normal.woff",
    "ibm-plex-mono-latin-600-normal.woff",
)


def fonts_dir() -> Path:
    return resource_path("app", "ui", "assets", "fonts")


def load_fonts(directory: Path | str | None = None) -> dict[str, bool]:
    """Register the bundled fonts; returns ``{family: loaded}`` and never raises.

    A family counts as loaded when at least one of its files registered. Needs a
    ``QGuiApplication`` to exist (Qt ignores font registration otherwise).
    """
    folder = Path(directory) if directory is not None else fonts_dir()
    loaded = {SANS_FAMILY: False, MONO_FAMILY: False}
    for name in FONT_FILES:
        path = folder / name
        try:
            if not path.is_file():
                continue
            font_id = QFontDatabase.addApplicationFont(str(path))
        except Exception:               # pragma: no cover - defensive: a font must never stop the app
            continue
        if font_id < 0:
            continue
        for family in QFontDatabase.applicationFontFamilies(font_id):
            if family in loaded:
                loaded[family] = True
    return loaded


def family_available(family: str) -> bool:
    return family in QFontDatabase.families()
