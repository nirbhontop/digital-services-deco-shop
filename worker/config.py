"""Runtime configuration for the Decor Vault uiautomator2 worker."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

WORKER_DIR = Path(__file__).resolve().parent


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name, "").strip().lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


def _int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    try:
        return max(minimum, int(raw)) if raw else default
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    api_base_url: str
    api_key: str
    hmac_secret: str
    worker_id: str
    instance_name: str
    memu_addr: str
    adb_path: str
    memu_instance_index: int
    memuc_path: str
    discord_package: str
    google_play_package: str
    google_play_password: str
    poll_interval_seconds: int
    lease_seconds: int
    request_timeout_seconds: int
    hold_cooldown_seconds: int
    ui_wait_seconds: int
    selectors_file: Path
    screenshot_dir: Path
    log_dir: Path
    auto_launch_discord: bool
    max_cpu_percent: float
    min_free_ram_mb: int
    poll_backoff_max_seconds: int
    pressure_pause_max_seconds: int
    screenshot_retention_days: int
    max_concurrent_memu: int
    dry_run: bool

    @property
    def selectors_path(self) -> Path:
        return _resolve_path(str(self.selectors_file))

    @property
    def screenshots_path(self) -> Path:
        return _resolve_path(str(self.screenshot_dir))

    @property
    def logs_path(self) -> Path:
        return _resolve_path(str(self.log_dir))


def _resolve_path(value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else (WORKER_DIR / path).resolve()


def load_settings() -> Settings:
    load_dotenv(WORKER_DIR / ".env")
    api_key = os.getenv("ADMIN_API_KEY", "").strip()
    hmac_secret = os.getenv("WORKER_HMAC_SECRET", "").strip()
    if not api_key and not hmac_secret:
        raise SystemExit("Set ADMIN_API_KEY (Bearer) or WORKER_HMAC_SECRET (HMAC) in worker/.env")

    selectors = os.getenv("SELECTORS_FILE", "selectors.json").strip() or "selectors.json"
    settings = Settings(
        api_base_url=os.getenv("API_BASE_URL", "http://127.0.0.1:3000").strip().rstrip("/"),
        api_key=api_key,
        hmac_secret=hmac_secret,
        worker_id=os.getenv("WORKER_ID", "rdp-memu-01").strip(),
        instance_name=os.getenv("INSTANCE_NAME", "MEmu-01").strip(),
        memu_addr=os.getenv("MEMU_ADDR", "127.0.0.1:21503").strip(),
        adb_path=os.getenv("ADB_PATH", "adb").strip(),
        memu_instance_index=_int("MEMU_INSTANCE_INDEX", 0, 0),
        memuc_path=os.getenv("MEMUC_PATH", "").strip(),
        discord_package=os.getenv("DISCORD_PACKAGE", "com.discord").strip(),
        google_play_package=os.getenv(
            "GOOGLE_PLAY_PACKAGE", "com.android.vending"
        ).strip(),
        google_play_password=os.getenv("GOOGLE_PLAY_PASSWORD", ""),
        poll_interval_seconds=_int("POLL_INTERVAL_SECONDS", 8),
        lease_seconds=_int("LEASE_SECONDS", 90, 15),
        request_timeout_seconds=_int("REQUEST_TIMEOUT_SECONDS", 20),
        hold_cooldown_seconds=_int("HOLD_COOLDOWN_SECONDS", 900, 0),
        ui_wait_seconds=_int("UI_WAIT_SECONDS", 25),
        selectors_file=_resolve_path(selectors),
        screenshot_dir=_resolve_path(os.getenv("SCREENSHOT_DIR", "logs/screenshots")),
        log_dir=_resolve_path(os.getenv("LOG_DIR", "logs")),
        auto_launch_discord=_bool("AUTO_LAUNCH_DISCORD", True),
        max_cpu_percent=float(os.getenv("MAX_CPU_PERCENT", "85") or 85),
        min_free_ram_mb=_int("MIN_FREE_RAM_MB", 700),
        poll_backoff_max_seconds=_int("POLL_BACKOFF_MAX_SECONDS", 120),
        pressure_pause_max_seconds=_int("PRESSURE_PAUSE_MAX_SECONDS", 90),
        screenshot_retention_days=_int("SCREENSHOT_RETENTION_DAYS", 7),
        max_concurrent_memu=_int("MAX_CONCURRENT_MEMU", 1),
        dry_run=_bool("DRY_RUN", False),
    )
    settings.screenshot_dir.mkdir(parents=True, exist_ok=True)
    settings.log_dir.mkdir(parents=True, exist_ok=True)
    return settings
