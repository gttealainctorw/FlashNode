"""Persistent user preferences (JSON file in the user data folder; no Qt)."""

import json
import os
from dataclasses import asdict, dataclass, fields
from pathlib import Path

from app.paths import user_data_dir

BAUD_RATES = (115200, 230400, 460800, 921600)
THEMES = ("dark", "light")
SOURCES = ("catalog", "custom")
LANGUAGES = ("en", "es")
MAX_PATH_CHARS = 1024


@dataclass
class Settings:
    baud: int = 115200
    erase_before_write: bool = True
    firmware_source: str = "catalog"          # "catalog" | "custom"
    custom_path: str = ""
    custom_offset: int | None = None
    backup_before_flash: bool = False
    workshop_mode: bool = False
    theme: str = "dark"                       # "dark" | "light"
    language: str = "en"                      # "en" | "es"


def settings_path() -> Path:
    return user_data_dir() / "settings.json"


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


_VALIDATORS = {
    "baud": lambda v: _is_int(v) and v in BAUD_RATES,
    "erase_before_write": lambda v: isinstance(v, bool),
    "firmware_source": lambda v: v in SOURCES,
    "custom_path": lambda v: isinstance(v, str) and len(v) <= MAX_PATH_CHARS and "\x00" not in v,
    "custom_offset": lambda v: v is None or (_is_int(v) and 0 <= v <= 0xFFFFFFFF),
    "backup_before_flash": lambda v: isinstance(v, bool),
    "workshop_mode": lambda v: isinstance(v, bool),
    "theme": lambda v: v in THEMES,
    "language": lambda v: v in LANGUAGES,
}


def from_dict(data) -> Settings:
    """Build Settings from untrusted data: each invalid field falls back to its default."""
    settings = Settings()
    if not isinstance(data, dict):
        return settings
    for f in fields(Settings):
        if f.name in data:
            try:
                valid = bool(_VALIDATORS[f.name](data[f.name]))
            except TypeError:           # unhashable values in "in" checks
                valid = False
            if valid:
                setattr(settings, f.name, data[f.name])
    return settings


def load(path=None) -> Settings:
    """Read settings; never raises (missing/corrupt file -> defaults)."""
    try:
        text = Path(path or settings_path()).read_text(encoding="utf-8")
        return from_dict(json.loads(text))
    except (OSError, ValueError, RecursionError):
        return Settings()


def save(settings: Settings, path=None) -> bool:
    """Write settings atomically; returns False (never raises) when the file cannot be written."""
    target = Path(path or settings_path())
    tmp = target.with_name(target.name + ".tmp")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(json.dumps(asdict(from_dict(asdict(settings))), indent=2), encoding="utf-8")
        os.replace(tmp, target)
        return True
    except OSError:
        try:
            tmp.unlink()
        except OSError:
            pass
        return False
