"""Host CPU/RAM load probe used for worker backpressure."""

from __future__ import annotations

import time
from dataclasses import dataclass

try:
    import psutil
except ImportError:  # pragma: no cover - dependency listed in requirements.txt
    psutil = None  # type: ignore[assignment]


@dataclass(frozen=True)
class HostLoad:
    cpu_percent: float
    memory_percent: float
    free_ram_mb: int
    overloaded: bool
    reasons: tuple[str, ...]

    def as_meta(self) -> dict[str, object]:
        return {
            "cpuPercent": round(self.cpu_percent, 1),
            "memoryPercent": round(self.memory_percent, 1),
            "freeRamMb": self.free_ram_mb,
            "overloaded": self.overloaded,
            "loadReasons": list(self.reasons),
        }


class HostMonitor:
    """Cheap host pressure check sampled before claiming and around UI taps."""

    def __init__(
        self,
        max_cpu_percent: float = 85.0,
        min_free_ram_mb: int = 700,
        cache_seconds: float = 2.0,
    ) -> None:
        self.max_cpu_percent = max_cpu_percent
        self.min_free_ram_mb = min_free_ram_mb
        self.cache_seconds = max(0.0, cache_seconds)
        self._cached: HostLoad | None = None
        self._sampled_at = 0.0

    def sample(self, force: bool = False) -> HostLoad:
        now = time.monotonic()
        if (
            not force
            and self._cached is not None
            and now - self._sampled_at < self.cache_seconds
        ):
            return self._cached
        load = self._read()
        self._cached = load
        self._sampled_at = now
        return load

    def _read(self) -> HostLoad:
        if psutil is None:
            return HostLoad(0.0, 0.0, 0, False, ())
        try:
            cpu = float(psutil.cpu_percent(interval=0.15))
            vm = psutil.virtual_memory()
            free_mb = int(vm.available / (1024 * 1024))
            reasons: list[str] = []
            if cpu >= self.max_cpu_percent:
                reasons.append(f"cpu {cpu:.0f}% >= {self.max_cpu_percent:.0f}%")
            if free_mb < self.min_free_ram_mb:
                reasons.append(f"free RAM {free_mb} MB < {self.min_free_ram_mb} MB")
            return HostLoad(
                cpu_percent=cpu,
                memory_percent=float(vm.percent),
                free_ram_mb=free_mb,
                overloaded=bool(reasons),
                reasons=tuple(reasons),
            )
        except Exception:
            return HostLoad(0.0, 0.0, 0, False, ())

    @property
    def overloaded(self) -> bool:
        return self.sample().overloaded
