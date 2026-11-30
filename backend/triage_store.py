from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

TriageStatus = Literal["done", "snoozed"]


class TriageStore:
    """Stores local-only snooze and done/dismiss state without touching Telegram."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(self.path.parent, 0o700)
        except OSError:
            pass
        self._data: dict[str, dict[str, Any]] = self._load()

    def _load(self) -> dict[str, dict[str, Any]]:
        if not self.path.exists():
            return {}
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
        except (OSError, json.JSONDecodeError):
            pass
        return {}

    def _save(self) -> None:
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._data, indent=2), encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        tmp.replace(self.path)

    def get_effective(
        self, chat_id: int, last_message_id: int | None
    ) -> dict[str, Any] | None:
        entry = self._data.get(str(chat_id))
        if not entry:
            return None

        status = entry.get("status")
        now = datetime.now(timezone.utc)

        if status == "snoozed":
            until_raw = entry.get("snoozed_until")
            if until_raw:
                try:
                    until_dt = datetime.fromisoformat(until_raw)
                    if until_dt.tzinfo is None:
                        until_dt = until_dt.replace(tzinfo=timezone.utc)
                    if now >= until_dt:
                        # Snooze expired — resurface automatically
                        self.clear(chat_id)
                        return None
                except ValueError:
                    pass
            return entry

        if status == "done":
            done_msg_id = entry.get("done_message_id")
            if (
                done_msg_id is not None
                and last_message_id is not None
                and last_message_id > done_msg_id
            ):
                # A newer message arrived after marking done — resurface automatically
                self.clear(chat_id)
                return None
            return entry

        return None

    def mark_done(self, chat_id: int, last_message_id: int | None) -> dict[str, Any]:
        entry = {
            "status": "done",
            "done_message_id": last_message_id,
            "snoozed_until": None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        self._data[str(chat_id)] = entry
        self._save()
        return entry

    def snooze(self, chat_id: int, until_iso: str) -> dict[str, Any]:
        entry = {
            "status": "snoozed",
            "snoozed_until": until_iso,
            "done_message_id": None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        self._data[str(chat_id)] = entry
        self._save()
        return entry

    def clear(self, chat_id: int) -> None:
        key = str(chat_id)
        if key in self._data:
            del self._data[key]
            self._save()
