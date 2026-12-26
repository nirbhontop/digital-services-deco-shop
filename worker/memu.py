"""MEmu Play / ADB helpers used by the worker and bootstrap scripts."""

from __future__ import annotations

import os
import shutil
import subprocess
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
