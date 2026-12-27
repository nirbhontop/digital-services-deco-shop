"""Decor Vault MEmu / uiautomator2 fulfillment worker.

Polls the shop API with lease/heartbeat semantics + host backpressure:
  1. Samples CPU/RAM/ADB/MEmu state before claiming. When overloaded or MEmu
     is restarting the worker backs off exponentially and claims nothing.
  2. POST /api/admin/worker/heartbeat (claim=true) -> exclusive order lease
  3. Runs the Discord gift flow with a pre-click guard that pauses while the
     host is under pressure (lease renewals continue in the background)
  4. POST /api/admin/worker/deliver with the gift link, or
     POST /api/admin/worker/hold with a screenshot + reason on any anomaly
"""

from __future__ import annotations

import argparse
import json
import signal
import sys
import threading
import time
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import uiautomator2 as u2

from api_client import ApiError, WorkerApiClient
from config import Settings, load_settings
from flow import DiscordGiftFlow, HoldError
from hostload import HostLoad, HostMonitor
from memu import adb_connect, adb_is_online, find_memuc, memu_vm_state

VERSION = "1.2.0"


class JsonLogger:
    def __init__(self, settings: Settings, worker_id: str) -> None:
        self.path = settings.logs_path / "worker.log"
        self.worker_id = worker_id
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def event(self, level: str, event: str, **fields: Any) -> None:
        record = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": level,
            "event": event,
            "workerId": self.worker_id,
            **fields,
        }
        line = json.dumps(record, default=str, separators=(",", ":"))
        print(line, flush=True)
        try:
            with self.path.open("a", encoding="utf-8") as handle:
                handle.write(line + "\n")
        except OSError:
            pass


def _capture_screenshot(device: Any, settings: Settings, order_id: str) -> str | None:
    if device is None:
        return None
    safe_id = "".join(ch for ch in order_id if ch.isalnum() or ch in "-_")[:48]
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target = settings.screenshots_path / f"{safe_id}-{stamp}.png"
    try:
        settings.screenshots_path.mkdir(parents=True, exist_ok=True)
        device.screenshot(str(target))
        return str(target)
    except Exception:
        return None


def _prune_old_screenshots(settings: Settings, logger: JsonLogger) -> None:
    days = settings.screenshot_retention_days
    if days <= 0:
        return
    cutoff = time.time() - days * 86400
    removed = 0
    try:
        for path in settings.screenshots_path.glob("*.png"):
            try:
                if path.stat().st_mtime < cutoff:
                    path.unlink()
                    removed += 1
            except OSError:
                continue
    except OSError:
        return
    if removed:
        logger.event("info", "screenshots_pruned", removed=removed, retentionDays=days)


def _probe(settings: Settings, memuc_path: str | None, cache: dict[str, Any]) -> tuple[bool, str]:
    """ADB health + cached memuc VM state (ADB 3s, VM 10s TTL) — stays lightweight."""
    now = time.time()
    if now - float(cache.get("vm_ts", 0)) > 10:
        cache["vm"] = memu_vm_state(memuc_path, settings.memu_instance_index)
        cache["vm_ts"] = now
    if now - float(cache.get("adb_ts", 0)) > 3:
        adb_ok = adb_is_online(settings.adb_path, settings.memu_addr)
        if not adb_ok and adb_connect(settings.adb_path, settings.memu_addr):
            adb_ok = adb_is_online(settings.adb_path, settings.memu_addr)
        cache["adb"] = adb_ok
        cache["adb_ts"] = now
        # Re-check the VM state whenever ADB flipped, so restarts are visible fast.
        cache["vm_ts"] = 0
    return bool(cache.get("adb", False)), str(cache.get("vm", "unknown"))


def _pressure_reason(
    adb_connected: bool,
    vm_state: str,
    load: HostLoad,
    memuc_available: bool,
) -> str | None:
    if not adb_connected:
        return "adb_offline"
    if memuc_available:
        if vm_state in ("starting", "stopping"):
            return f"memu_{vm_state}"
        if vm_state in ("stopped", "not_running"):
            return "memu_stopped"
    if load.overloaded:
        return "host_overloaded: " + ", ".join(load.reasons)
    return None


class LeaseRenewer(threading.Thread):
    """Keeps the worker's order lease alive during slow UI automation/pauses."""

    def __init__(
        self,
        settings: Settings,
        order_id: str,
        status_fetcher: Any,
        logger: JsonLogger,
    ) -> None:
        super().__init__(daemon=True, name="lease-renewer")
        self.settings = settings
        self.order_id = order_id
        self.status_fetcher = status_fetcher
        self.logger = logger
        self.stop_event = threading.Event()
        self.api = WorkerApiClient(
            settings.api_base_url,
            settings.worker_id,
            api_key=settings.api_key,
            hmac_secret=settings.hmac_secret,
            timeout=settings.request_timeout_seconds,
        )

    def run(self) -> None:
        interval = max(5, min(self.settings.lease_seconds // 3, 20))
        while not self.stop_event.wait(interval):
            try:
                adb_connected, vm_state, load = self.status_fetcher()
                self.api.heartbeat(
                    status="busy",
                    current_order_id=self.order_id,
                    claim=False,
                    memu_addr=self.settings.memu_addr,
                    adb_connected=adb_connected,
                    memu_vm_state=vm_state,
                    meta=load.as_meta(),
                )
            except Exception as exc:
                self.logger.event(
                    "warn",
                    "lease_renew_failed",
                    orderId=self.order_id,
                    error=str(exc),
                )


def _connect_device(settings: Settings) -> Any:
    if not adb_connect(settings.adb_path, settings.memu_addr):
        raise HoldError(f"ADB could not connect to MEmu at {settings.memu_addr}")
    try:
        device = u2.connect(settings.memu_addr)
    except Exception as exc:
        raise HoldError(f"uiautomator2 could not attach to {settings.memu_addr}: {exc}") from exc
    return device


def process_lease(
    settings: Settings,
    api: WorkerApiClient,
    logger: JsonLogger,
    lease: dict[str, Any],
    memuc_path: str | None,
    monitor: HostMonitor,
    probe_cache: dict[str, Any],
) -> None:
    order_id = lease["orderId"]
    logger.event(
        "info",
        "lease_acquired",
        orderId=order_id,
        orderNumber=lease.get("orderNumber"),
        itemName=lease.get("itemName"),
        expiresAt=lease.get("expiresAt"),
        dryRun=settings.dry_run,
    )

    latest: dict[str, Any] = {"adb": False, "vm": "unknown", "load": HostLoad(0.0, 0.0, 0, False, ())}

    def refresh_status() -> tuple[bool, str, HostLoad]:
        adb_connected, vm_state = _probe(settings, memuc_path, probe_cache)
        load = monitor.sample()
        latest.update({"adb": adb_connected, "vm": vm_state, "load": load})
        return adb_connected, vm_state, load

    renewer = LeaseRenewer(settings, order_id, refresh_status, logger)
    renewer.start()

    def flow_guard() -> None:
        start = time.monotonic()
        while True:
            adb_connected, vm_state, load = refresh_status()
            reason = _pressure_reason(adb_connected, vm_state, load, bool(memuc_path))
            if reason is None:
                return
            elapsed = time.monotonic() - start
            if elapsed >= settings.pressure_pause_max_seconds:
                raise HoldError(
                    f"Paused UI automation for {int(elapsed)}s due to host pressure ({reason})"
                )
            logger.event(
                "warn",
                "flow_paused",
                orderId=order_id,
                reason=reason,
                elapsedSeconds=int(elapsed),
                **load.as_meta(),
            )
            time.sleep(2.0)

    device: Any = None
    link: str | None = None
    hold_reason: str | None = None
    try:
        # Wait out transient host/VM pressure before touching the UI; a lease is
        # renewed in the background while this pauses, and only a timeout holds.
        flow_guard()
        device = _connect_device(settings)
        flow = DiscordGiftFlow(
            settings,
            on_step=lambda step: logger.event("debug", "flow_step", orderId=order_id, step=step),
            guard=flow_guard,
        )
        link = flow.run(device, lease)
    except HoldError as exc:
        hold_reason = str(exc)
    except Exception as exc:  # noqa: BLE001 - any UI automation failure becomes a hold
        hold_reason = f"Unexpected worker error: {exc}"
    finally:
        # Stop renewals before deliver/hold so the terminal call cannot race a renewal.
        renewer.stop_event.set()
        renewer.join(timeout=2)

    if settings.dry_run and link:
        # Defensive: a dry run must never deliver, even if a flow somehow
        # produced a link without passing through the pre-Buy stop.
        hold_reason = "Dry run: delivery disabled (stopped before final Buy tap)"
        link = None

    if hold_reason is not None or not link:
        _handle_hold(settings, api, logger, device, order_id, hold_reason or "No gift link produced")
        return

    try:
        result = api.deliver(
            order_id,
            link,
            note=f"Delivered by MEmu Google Play worker {settings.worker_id}",
        )
        order = result.get("order", {})
        logger.event(
            "info",
            "order_delivered",
            orderId=order_id,
            orderNumber=order.get("orderNumber", lease.get("orderNumber")),
            giftUrl=link,
        )
        _release_local(settings, order_id)
    except ApiError as exc:
        _handle_hold(settings, api, logger, device, order_id, f"Deliver API error {exc.status}: {exc}")
    except Exception as exc:  # noqa: BLE001
        _handle_hold(settings, api, logger, device, order_id, f"Unexpected deliver error: {exc}")


def _handle_hold(
    settings: Settings,
    api: WorkerApiClient,
    logger: JsonLogger,
    device: Any,
    order_id: str,
    reason: str,
) -> None:
    screenshot = _capture_screenshot(device, settings, order_id)
    logger.event("warn", "order_hold_started", orderId=order_id, reason=reason, screenshot=screenshot)
    try:
        api.hold(order_id, reason, screenshot)
        logger.event("warn", "order_held", orderId=order_id, reason=reason, screenshot=screenshot)
    except Exception as exc:  # noqa: BLE001
        logger.event("error", "order_hold_failed", orderId=order_id, error=str(exc))
        try:
            api.hold(order_id, f"{reason} (hold API error: {exc})", screenshot)
        except Exception:
            pass
    _set_cooldown(settings, order_id)


# Cooldown state keeps a worker from immediately re-claiming an order it just
# placed on hold. Stored in a small JSON file so restarts respect it.
def _cooldown_path(settings: Settings) -> Path:
    return settings.logs_path / "hold-cooldown.json"


def _set_cooldown(settings: Settings, order_id: str) -> None:
    path = _cooldown_path(settings)
    data: dict[str, float] = {}
    try:
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        data = {}
    data[order_id] = time.time() + settings.hold_cooldown_seconds
    try:
        path.write_text(json.dumps(data), encoding="utf-8")
    except OSError:
        pass


def _release_local(settings: Settings, order_id: str) -> None:
    path = _cooldown_path(settings)
    if not path.exists():
        return
    try:
        data: dict[str, float] = json.loads(path.read_text(encoding="utf-8"))
        data.pop(order_id, None)
        path.write_text(json.dumps(data), encoding="utf-8")
    except Exception:
        pass


def _active_cooldowns(settings: Settings) -> list[str]:
    path = _cooldown_path(settings)
    if not path.exists():
        return []
    try:
        data: dict[str, float] = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    now = time.time()
    return [order_id for order_id, until in data.items() if until > now]


def _in_cooldown(settings: Settings, order_id: str) -> bool:
    return order_id in _active_cooldowns(settings)


def main() -> int:
    parser = argparse.ArgumentParser(description="Decor Vault MEmu uiautomator2 worker")
    parser.add_argument("--once", action="store_true", help="Send one diagnostic heartbeat and exit")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help=(
            "Drive Discord up to the final Buy button, record a hold with a "
            "screenshot instead of buying, and exit after one order. Also "
            "enabled with DRY_RUN=true."
        ),
    )
    args = parser.parse_args()

    settings = load_settings()
    if args.dry_run and not settings.dry_run:
        settings = replace(settings, dry_run=True)
    logger = JsonLogger(settings, settings.worker_id)
    api = WorkerApiClient(
        settings.api_base_url,
        settings.worker_id,
        api_key=settings.api_key,
        hmac_secret=settings.hmac_secret,
        timeout=settings.request_timeout_seconds,
    )
    memuc_path = find_memuc(settings.memuc_path)
    probe_cache: dict[str, Any] = {}
    monitor = HostMonitor(settings.max_cpu_percent, settings.min_free_ram_mb)

    logger.event(
        "info",
        "worker_starting",
        version=VERSION,
        apiBaseUrl=settings.api_base_url,
        memuAddr=settings.memu_addr,
        memucPath=memuc_path,
        hmac=bool(settings.hmac_secret),
        maxConcurrentMemu=settings.max_concurrent_memu,
        maxCpuPercent=settings.max_cpu_percent,
        minFreeRamMb=settings.min_free_ram_mb,
        googlePlayPackage=settings.google_play_package,
        googlePlayPasswordConfigured=bool(settings.google_play_password),
        dryRun=settings.dry_run,
    )
    _prune_old_screenshots(settings, logger)

    if args.once:
        adb_connected, vm_state = _probe(settings, memuc_path, probe_cache)
        load = monitor.sample()
        result = api.heartbeat(
            status="idle",
            claim=False,
            memu_addr=settings.memu_addr,
            adb_connected=adb_connected,
            memu_vm_state=vm_state,
            meta={"once": True, "dryRun": settings.dry_run, **load.as_meta()},
        )
        logger.event(
            "info",
            "heartbeat_ok",
            adbConnected=adb_connected,
            memuVmState=vm_state,
            pendingFulfillment=result.get("pendingFulfillment"),
            **load.as_meta(),
        )
        return 0

    stop_event = threading.Event()

    def _stop(signum: int, _frame: Any) -> None:
        logger.event("info", "signal_received", signal=signum)
        stop_event.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _stop)
        except Exception:
            pass

    backoff_seconds = 0
    while not stop_event.is_set():
        wait_seconds = settings.poll_interval_seconds
        try:
            adb_connected, vm_state = _probe(settings, memuc_path, probe_cache)
            load = monitor.sample()
            pressure = _pressure_reason(adb_connected, vm_state, load, bool(memuc_path))

            if pressure is not None:
                # Back off polling + do not claim leases while host/VM is unwell.
                backoff_seconds = min(
                    settings.poll_backoff_max_seconds,
                    max(settings.poll_interval_seconds * 2, backoff_seconds * 2),
                )
                wait_seconds = max(backoff_seconds, 2)
                api.heartbeat(
                    status="paused",
                    claim=False,
                    memu_addr=settings.memu_addr,
                    adb_connected=adb_connected,
                    memu_vm_state=vm_state,
                    meta={
                        "backpressure": pressure,
                        "backoffSeconds": wait_seconds,
                        "pollIntervalSeconds": settings.poll_interval_seconds,
                        **load.as_meta(),
                    },
                )
                logger.event(
                    "warn",
                    "backpressure",
                    reason=pressure,
                    waitSeconds=wait_seconds,
                    adbConnected=adb_connected,
                    memuVmState=vm_state,
                    **load.as_meta(),
                )
            else:
                backoff_seconds = 0
                cooldowns = _active_cooldowns(settings)
                result = api.heartbeat(
                    status="idle",
                    claim=True,
                    memu_addr=settings.memu_addr,
                    adb_connected=adb_connected,
                    memu_vm_state=vm_state,
                    meta={"pollIntervalSeconds": settings.poll_interval_seconds, **load.as_meta()},
                    skip_order_ids=cooldowns,
                )
                logger.event(
                    "debug",
                    "heartbeat",
                    adbConnected=adb_connected,
                    memuVmState=vm_state,
                    pendingFulfillment=result.get("pendingFulfillment"),
                    lease=result.get("lease", {}).get("orderId") if result.get("lease") else None,
                    **load.as_meta(),
                )
                lease = result.get("lease")
                if lease:
                    order_id = lease["orderId"]
                    if _in_cooldown(settings, order_id):
                        # The server only returns leases for locally cooled-down
                        # orders when an operator requeued the order from
                        # /admin/orders after fixing MEmu/selectors.
                        logger.event("info", "retry_override", orderId=order_id)
                        _release_local(settings, order_id)
                    process_lease(
                        settings, api, logger, lease, memuc_path, monitor, probe_cache
                    )
                    if settings.dry_run:
                        logger.event(
                            "info",
                            "dry_run_complete",
                            orderId=order_id,
                            message="Dry run held the order before the final payment tap; exiting.",
                        )
                        stop_event.set()
        except ApiError as exc:
            logger.event("error", "api_error", status=exc.status, error=str(exc))
        except Exception as exc:  # noqa: BLE001
            logger.event("error", "loop_error", error=str(exc))
        if stop_event.wait(wait_seconds):
            break
    logger.event("info", "worker_stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
