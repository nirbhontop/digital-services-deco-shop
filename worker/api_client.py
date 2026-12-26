"""HTTP client for the worker/admin endpoints (Bearer or HMAC-SHA256)."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any

import requests


class ApiError(RuntimeError):
    def __init__(self, status: int, message: str, body: Any = None) -> None:
        super().__init__(f"HTTP {status}: {message}")
        self.status = status
        self.body = body


class WorkerApiClient:
    def __init__(
        self,
        base_url: str,
        worker_id: str,
        *,
        api_key: str = "",
        hmac_secret: str = "",
        timeout: int = 20,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.worker_id = worker_id
        self.api_key = api_key
        self.hmac_secret = hmac_secret
        self.timeout = timeout
        self.session = requests.Session()

    def _headers(self, raw_body: str) -> dict[str, str]:
        headers = {"Accept": "application/json", "x-worker-id": self.worker_id}
        if self.hmac_secret:
            timestamp = str(int(time.time()))
            signature = hmac.new(
                self.hmac_secret.encode("utf-8"),
                f"{timestamp}.{raw_body}".encode("utf-8"),
                hashlib.sha256,
            ).hexdigest()
            headers["x-worker-timestamp"] = timestamp
            headers["x-worker-signature"] = signature
        elif self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    def _request(self, method: str, path: str, payload: dict[str, Any] | None = None) -> Any:
        raw_body = json.dumps(payload, separators=(",", ":")) if payload is not None else ""
        headers = self._headers(raw_body)
        if payload is not None:
            headers["Content-Type"] = "application/json"
        response = self.session.request(
            method,
            f"{self.base_url}{path}",
            data=raw_body.encode("utf-8") if raw_body else None,
            headers=headers,
            timeout=self.timeout,
        )
        try:
            body = response.json()
        except ValueError:
            body = {"error": response.text[:500]}
        if not response.ok:
            raise ApiError(response.status_code, str(body.get("error", "request failed")), body)
        return body

    def heartbeat(
        self,
        *,
        status: str,
        current_order_id: str | None = None,
        claim: bool = False,
        memu_addr: str | None = None,
        adb_connected: bool = False,
        memu_vm_state: str | None = None,
        meta: dict[str, Any] | None = None,
        skip_order_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "workerId": self.worker_id,
            "status": status,
            "currentOrderId": current_order_id,
            "claim": claim,
            "adbConnected": adb_connected,
            "version": "1.0.0",
        }
        if memu_addr:
            payload["memuAddr"] = memu_addr
        if memu_vm_state:
            payload["memuVmState"] = memu_vm_state
        if meta:
            payload["meta"] = meta
        if skip_order_ids:
            payload["skipOrderIds"] = skip_order_ids[:50]
        return self._request("POST", "/api/admin/worker/heartbeat", payload)

    def deliver(self, order_id: str, delivery_payload: str, note: str | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "workerId": self.worker_id,
            "orderId": order_id,
            "deliveryPayload": delivery_payload,
        }
        if note:
            payload["note"] = note[:1000]
        return self._request("POST", "/api/admin/worker/deliver", payload)

    def hold(self, order_id: str, reason: str, screenshot_path: str | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "workerId": self.worker_id,
            "orderId": order_id,
            "reason": reason[:1000],
        }
        if screenshot_path:
            payload["screenshotPath"] = screenshot_path[:500]
        return self._request("POST", "/api/admin/worker/hold", payload)

    def list_pending_orders(self, limit: int = 10) -> dict[str, Any]:
        return self._request("GET", f"/api/admin/orders?status=pending_fulfillment&limit={limit}")
