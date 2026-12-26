"""MEmu Play / ADB helpers used by the worker and bootstrap scripts."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

COMMON_MEMUC_PATHS = [
    r"C:\Program Files\Microvirt\MEmu\memuc.exe",
    r"C:\Program Files (x86)\Microvirt\MEmu\memuc.exe",
    r"D:\Program Files\Microvirt\MEmu\memuc.exe",
    r"D:\Program Files (x86)\Microvirt\MEmu\memuc.exe",
    r"C:\MEmu\memuc.exe",
    r"D:\MEmu\memuc.exe",
]


def find_memuc(explicit: str = "") -> str | None:
    if explicit and Path(explicit).exists():
        return explicit
    found = shutil.which("memuc")
    if found:
        return found
    for candidate in COMMON_MEMUC_PATHS:
        if Path(candidate).exists():
            return candidate
    return None


def run_cmd(args: list[str], timeout: int = 20) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        capture_output=True,
        text=True,
        timeout=timeout,
        encoding="utf-8",
        errors="replace",
    )


def adb_connect(adb_path: str, addr: str, timeout: int = 20) -> bool:
    try:
        result = run_cmd([adb_path, "connect", addr], timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return False
    output = f"{result.stdout}\n{result.stderr}".lower()
    return result.returncode == 0 and ("connected" in output or "already connected" in output)


def adb_is_online(adb_path: str, addr: str, timeout: int = 15) -> bool:
    try:
        devices = run_cmd([adb_path, "devices"], timeout=timeout)
        for line in devices.stdout.splitlines():
            parts = line.split()
            if len(parts) >= 2 and parts[0] == addr and parts[1] == "device":
                return True
        boot = run_cmd(
            [adb_path, "-s", addr, "shell", "getprop", "sys.boot_completed"],
            timeout=timeout,
        )
        return boot.returncode == 0 and boot.stdout.strip() == "1"
    except (OSError, subprocess.TimeoutExpired):
        return False


def memu_vm_state(memuc_path: str | None, instance_index: int) -> str:
    """Returns running | stopped | starting | stopping | unknown from memuc."""
    if not memuc_path:
        return "unknown"
    try:
        result = run_cmd([memuc_path, "isvmrunning", "-i", str(instance_index)], timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    output = f"{result.stdout}\n{result.stderr}".strip().lower()
    if not output:
        return "unknown"
    if "stopping" in output or "shutting" in output:
        return "stopping"
    if "starting" in output or "booting" in output or "launching" in output:
        return "starting"
    if "not running" in output or "stopped" in output or "notrun" in output:
        return "stopped"
    if "running" in output:
        return "running"
    return "unknown"


def memu_vm_running(memuc_path: str | None, instance_index: int) -> bool | None:
    state = memu_vm_state(memuc_path, instance_index)
    if state == "unknown":
        return None
    return state == "running"


def _memuc_command(memuc_path: str, *args: str, timeout: int = 60) -> bool:
    try:
        result = run_cmd([memuc_path, *args], timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def memu_start_vm(memuc_path: str | None, instance_index: int) -> bool:
    """Starts the MEmu VM via memuc; readiness is checked separately."""
    if not memuc_path:
        return False
    return _memuc_command(memuc_path, "start", "-i", str(instance_index))


def memu_stop_vm(memuc_path: str | None, instance_index: int) -> bool:
    if not memuc_path:
        return False
    return _memuc_command(memuc_path, "stop", "-i", str(instance_index))


def memu_health(
    memuc_path: str | None,
    instance_index: int,
    adb_path: str,
    addr: str,
    *,
    connect: bool = True,
) -> dict[str, object]:
    """Returns a small, JSON-safe health snapshot for the VM and ADB."""
    vm_state = memu_vm_state(memuc_path, instance_index)
    adb_online = adb_is_online(adb_path, addr)
    if not adb_online and connect:
        if adb_connect(adb_path, addr):
            adb_online = adb_is_online(adb_path, addr)
    return {
        "memuIndex": instance_index,
        "memuAddr": addr,
        "memucPath": memuc_path or "",
        "vmState": vm_state,
        "adbOnline": adb_online,
        "healthy": bool(memuc_path) and vm_state == "running" and adb_online,
    }


def memu_wait_ready(
    memuc_path: str | None,
    instance_index: int,
    adb_path: str,
    addr: str,
    timeout_seconds: int = 180,
) -> bool:
    """Waits until memuc reports the VM running and ADB boots to completion."""
    if not memuc_path:
        return False
    deadline = time.monotonic() + max(1, timeout_seconds)
    while time.monotonic() < deadline:
        if memu_vm_state(memuc_path, instance_index) == "running":
            if adb_is_online(adb_path, addr):
                return True
            if adb_connect(adb_path, addr) and adb_is_online(adb_path, addr):
                return True
        time.sleep(3.0)
    return False


def memu_restart_vm(
    memuc_path: str | None,
    instance_index: int,
    adb_path: str = "adb",
    addr: str = "127.0.0.1:21503",
    boot_timeout_seconds: int = 180,
) -> bool:
    """Stops (if needed), starts and waits for the MEmu VM to become ADB-ready."""
    if not memuc_path:
        return False
    state = memu_vm_state(memuc_path, instance_index)
    if state in ("running", "starting", "stopping"):
        memu_stop_vm(memuc_path, instance_index)
        stop_deadline = time.monotonic() + 30
        while time.monotonic() < stop_deadline:
            if memu_vm_state(memuc_path, instance_index) in ("stopped", "not_running"):
                break
            time.sleep(2.0)
        time.sleep(2.0)
    if not memu_start_vm(memuc_path, instance_index):
        return False
    return memu_wait_ready(
        memuc_path,
        instance_index,
        adb_path,
        addr,
        timeout_seconds=boot_timeout_seconds,
    )


def _cli() -> int:
    parser = argparse.ArgumentParser(description="Check or restart a MEmu VM over memuc/ADB")
    parser.add_argument("action", choices=("health", "restart"))
    parser.add_argument("--memuc-path", default="")
    parser.add_argument("--index", type=int, default=0)
    parser.add_argument("--adb-path", default="adb")
    parser.add_argument("--addr", default="127.0.0.1:21503")
    parser.add_argument("--boot-timeout", type=int, default=180)
    args = parser.parse_args()

    memuc_path = find_memuc(args.memuc_path)
    if args.action == "health":
        snapshot = memu_health(memuc_path, args.index, args.adb_path, args.addr)
        print(json.dumps(snapshot, indent=2))
        return 0 if snapshot["healthy"] else 1

    ok = memu_restart_vm(
        memuc_path,
        args.index,
        args.adb_path,
        args.addr,
        args.boot_timeout,
    )
    print(
        json.dumps(
            {
                "restarted": ok,
                "memuIndex": args.index,
                "memuAddr": args.addr,
                "memucPath": memuc_path or "",
            },
            indent=2,
        )
    )
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(_cli())
