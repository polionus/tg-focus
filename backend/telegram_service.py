from __future__ import annotations

import asyncio
import base64
import io
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import qrcode
from dotenv import load_dotenv
from telethon import TelegramClient, errors, utils
from telethon.tl.types import (
    Channel,
    Chat,
    DocumentAttributeAudio,
    DocumentAttributeFilename,
    DocumentAttributeSticker,
    DocumentAttributeVideo,
    Message,
    MessageMediaContact,
    MessageMediaDocument,
    MessageMediaGeo,
    MessageMediaPhoto,
    MessageMediaPoll,
    MessageMediaWebPage,
    User,
)

from .triage_store import TriageStore

PROJECT_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = PROJECT_ROOT / ".env"
DATA_DIR = PROJECT_ROOT / "data"
SESSION_PATH = DATA_DIR / "tg_focus"
TRIAGE_PATH = DATA_DIR / "triage.json"


def _format_duration_sec(seconds: int | float | None) -> str:
    if not seconds or seconds <= 0:
        return ""
    total = int(seconds)
    mins, secs = divmod(total, 60)
    hrs, mins = divmod(mins, 60)
    if hrs:
        return f"{hrs}:{mins:02d}:{secs:02d}"
    return f"{mins}:{secs:02d}"


def _describe_media(msg: Message) -> str | None:
    media = msg.media
    if media is None or isinstance(media, MessageMediaWebPage):
        return None
    if isinstance(media, MessageMediaPhoto):
        return "Photo"
    if isinstance(media, MessageMediaContact):
        name = " ".join(filter(None, [media.first_name, media.last_name])).strip()
        return f"Contact: {name}" if name else "Contact"
    if isinstance(media, MessageMediaPoll):
        question = getattr(getattr(media.poll, "question", None), "text", None)
        return f"Poll: {question}" if question else "Poll"
    if isinstance(media, MessageMediaGeo):
        return "Location"
    if isinstance(media, MessageMediaDocument) and media.document:
        attrs = getattr(media.document, "attributes", []) or []
        filename = None
        for attr in attrs:
            if isinstance(attr, DocumentAttributeSticker):
                alt = getattr(attr, "alt", "") or ""
                return f"Sticker {alt}".strip()
            if isinstance(attr, DocumentAttributeAudio):
                dur = _format_duration_sec(getattr(attr, "duration", 0))
                if getattr(attr, "voice", False):
                    return f"Voice note ({dur})" if dur else "Voice note"
                title = getattr(attr, "title", None)
                return f"Audio: {title}" if title else f"Audio ({dur})"
            if isinstance(attr, DocumentAttributeVideo):
                dur = _format_duration_sec(getattr(attr, "duration", 0))
                if getattr(attr, "round_message", False):
                    return f"Video note ({dur})" if dur else "Video note"
                return f"Video ({dur})" if dur else "Video"
            if isinstance(attr, DocumentAttributeFilename):
                filename = attr.file_name
        return f"File: {filename}" if filename else "Attachment"
    return "Media"


def _make_qr_data_url(url: str) -> str:
    qr = qrcode.QRCode(border=2, box_size=8)
    qr.add_data(url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def _is_muted(dialog: Any) -> bool:
    notify = getattr(getattr(dialog, "dialog", None), "notify_settings", None)
    if not notify:
        return False
    if getattr(notify, "silent", False):
        return True
    mute_until = getattr(notify, "mute_until", None)
    if isinstance(mute_until, datetime):
        if mute_until.tzinfo is None:
            mute_until = mute_until.replace(tzinfo=timezone.utc)
        return mute_until > datetime.now(timezone.utc)
    if isinstance(mute_until, int):
        return mute_until > int(datetime.now(timezone.utc).timestamp())
    return False


class TelegramService:
    def __init__(self) -> None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(DATA_DIR, 0o700)
        except OSError:
            pass
        self.triage = TriageStore(TRIAGE_PATH)
        self.client: TelegramClient | None = None
        self.me: dict[str, Any] | None = None
        self._lock = asyncio.Lock()

        # QR login state
        self._qr_task: asyncio.Task[None] | None = None
        self._qr_data_url: str | None = None
        self._qr_expires_at: str | None = None
        self._auth_state: str = "uninitialized"
        self._auth_error: str | None = None

    def _read_credentials(self) -> tuple[int | None, str | None]:
        load_dotenv(ENV_PATH, override=True)
        raw_id = (os.getenv("TELEGRAM_API_ID") or "").strip()
        raw_hash = (os.getenv("TELEGRAM_API_HASH") or "").strip()
        if not raw_id or not raw_hash:
            return None, None
        try:
            return int(raw_id), raw_hash
        except ValueError:
            return None, None

    def save_credentials(self, api_id: int, api_hash: str) -> None:
        lines: list[str] = []
        if ENV_PATH.exists():
            lines = ENV_PATH.read_text(encoding="utf-8").splitlines()

        updated_id = False
        updated_hash = False
        out: list[str] = []
        for line in lines:
            if line.startswith("TELEGRAM_API_ID="):
                out.append(f"TELEGRAM_API_ID={api_id}")
                updated_id = True
            elif line.startswith("TELEGRAM_API_HASH="):
                out.append(f"TELEGRAM_API_HASH={api_hash.strip()}")
                updated_hash = True
            else:
                out.append(line)

        if not updated_id:
            out.append(f"TELEGRAM_API_ID={api_id}")
        if not updated_hash:
            out.append(f"TELEGRAM_API_HASH={api_hash.strip()}")

        ENV_PATH.write_text("\n".join(out) + "\n", encoding="utf-8")
        try:
            os.chmod(ENV_PATH, 0o600)
        except OSError:
            pass

    async def startup(self) -> None:
        await self._ensure_client()

    async def shutdown(self) -> None:
        await self._cancel_qr_task()
        if self.client is not None:
            await self.client.disconnect()
            self.client = None

    async def _cancel_qr_task(self) -> None:
        if self._qr_task is not None and not self._qr_task.done():
            self._qr_task.cancel()
            try:
                await self._qr_task
            except asyncio.CancelledError:
                pass
        self._qr_task = None
        self._qr_data_url = None
        self._qr_expires_at = None

    async def _ensure_client(self) -> bool:
        api_id, api_hash = self._read_credentials()
        if not api_id or not api_hash:
            self._auth_state = "needs_credentials"
            return False

        if self.client is None:
            self.client = TelegramClient(str(SESSION_PATH), api_id, api_hash)

        if not self.client.is_connected():
            await self.client.connect()

        if await self.client.is_user_authorized():
            me = await self.client.get_me()
            if me is not None:
                self.me = {
                    "id": me.id,
                    "name": utils.get_display_name(me),
                    "username": getattr(me, "username", None),
                }
                self._auth_state = "authorized"
                self._auth_error = None
                self._harden_session_file()
                return True

        if self._auth_state not in ("qr_waiting", "needs_2fa"):
            self._auth_state = "needs_login"
        return False

    def _harden_session_file(self) -> None:
        session_file = SESSION_PATH.with_suffix(".session")
        if session_file.exists():
            try:
                os.chmod(session_file, 0o600)
            except OSError:
                pass

    async def get_auth_status(self) -> dict[str, Any]:
        api_id, api_hash = self._read_credentials()
        if not api_id or not api_hash:
            return {
                "state": "needs_credentials",
                "has_credentials": False,
                "me": None,
                "qr_data_url": None,
                "qr_expires_at": None,
                "error": self._auth_error,
            }

        if self._auth_state not in ("qr_waiting", "needs_2fa"):
            await self._ensure_client()

        return {
            "state": self._auth_state,
            "has_credentials": True,
            "me": self.me,
            "qr_data_url": self._qr_data_url,
            "qr_expires_at": self._qr_expires_at,
            "error": self._auth_error,
        }

    async def start_qr_login(self) -> dict[str, Any]:
        async with self._lock:
            ready = await self._ensure_client()
            if ready:
                return await self.get_auth_status()
            if self.client is None:
                return await self.get_auth_status()

            await self._cancel_qr_task()
            self._auth_error = None
            qr_login = await self.client.qr_login()
            self._qr_data_url = _make_qr_data_url(qr_login.url)
            expires = qr_login.expires
            if expires.tzinfo is None:
                expires = expires.replace(tzinfo=timezone.utc)
            self._qr_expires_at = expires.isoformat()
            self._auth_state = "qr_waiting"
            self._qr_task = asyncio.create_task(self._watch_qr_login(qr_login))
            return await self.get_auth_status()

    async def _watch_qr_login(self, qr_login: Any) -> None:
        assert self.client is not None
        try:
            for _ in range(15):
                expires = qr_login.expires
                if expires.tzinfo is None:
                    expires = expires.replace(tzinfo=timezone.utc)
                timeout = max(
                    1.0, (expires - datetime.now(timezone.utc)).total_seconds() - 1.0
                )
                try:
                    await qr_login.wait(timeout=timeout)
                    me = await self.client.get_me()
                    if me is not None:
                        self.me = {
                            "id": me.id,
                            "name": utils.get_display_name(me),
                            "username": getattr(me, "username", None),
                        }
                        self._auth_state = "authorized"
                        self._auth_error = None
                        self._qr_data_url = None
                        self._qr_expires_at = None
                        self._harden_session_file()
                    return
                except asyncio.TimeoutError:
                    await qr_login.recreate()
                    self._qr_data_url = _make_qr_data_url(qr_login.url)
                    next_exp = qr_login.expires
                    if next_exp.tzinfo is None:
                        next_exp = next_exp.replace(tzinfo=timezone.utc)
                    self._qr_expires_at = next_exp.isoformat()
                except errors.SessionPasswordNeededError:
                    self._auth_state = "needs_2fa"
                    self._qr_data_url = None
                    self._qr_expires_at = None
                    self._auth_error = None
                    return
            self._auth_state = "needs_login"
            self._qr_data_url = None
            self._qr_expires_at = None
            self._auth_error = "QR code session timed out. Click Generate QR to try again."
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._auth_state = "needs_login"
            self._qr_data_url = None
            self._qr_expires_at = None
            self._auth_error = str(exc)

    async def submit_2fa_password(self, password: str) -> dict[str, Any]:
        if self.client is None:
            raise RuntimeError("Telegram client not initialized.")
        try:
            await self.client.sign_in(password=password)
        except errors.PasswordHashInvalidError as exc:
            raise ValueError("Invalid 2FA cloud password. Please try again.") from exc

        me = await self.client.get_me()
        if me is None:
            raise RuntimeError("Telegram did not complete authorization.")

        self.me = {
            "id": me.id,
            "name": utils.get_display_name(me),
            "username": getattr(me, "username", None),
        }
        self._auth_state = "authorized"
        self._auth_error = None
        self._harden_session_file()
        return await self.get_auth_status()

    async def _require_authorized(self) -> TelegramClient:
        ready = await self._ensure_client()
        if not ready or self.client is None:
            raise PermissionError("Not logged in to Telegram.")
        return self.client

    async def list_dialogs(self, limit: int = 200) -> list[dict[str, Any]]:
        client = await self._require_authorized()
        dialogs = await client.get_dialogs(limit=limit)

        results: list[dict[str, Any]] = []
        for dialog in dialogs:
            entity = dialog.entity
            chat_id = int(dialog.id)

            if isinstance(entity, User):
                if getattr(entity, "is_self", False):
                    kind = "saved"
                elif chat_id == 777000:
                    kind = "system"
                elif getattr(entity, "bot", False):
                    kind = "bot"
                elif getattr(entity, "deleted", False):
                    kind = "deleted"
                else:
                    kind = "human"
                username = getattr(entity, "username", None)
                title = utils.get_display_name(entity) or "Unknown"
            elif isinstance(entity, Chat):
                kind = "group"
                username = None
                title = getattr(entity, "title", None) or "Group"
            elif isinstance(entity, Channel):
                kind = "group" if getattr(entity, "megagroup", False) else "channel"
                username = getattr(entity, "username", None)
                title = getattr(entity, "title", None) or "Channel"
            else:
                kind = "other"
                username = None
                title = dialog.name or str(chat_id)

            msg: Message | None = dialog.message
            last_message_id = msg.id if msg else None
            last_message_date = (
                msg.date.astimezone(timezone.utc).isoformat()
                if msg and msg.date
                else None
            )
            last_sender_is_me = bool(msg.out) if msg else False
            media_label = _describe_media(msg) if msg else None
            raw_text = (msg.message or "").strip() if msg else ""
            if raw_text and media_label:
                preview = f"[{media_label}] {raw_text}"
            elif raw_text:
                preview = raw_text
            elif media_label:
                preview = f"[{media_label}]"
            else:
                preview = ""

            unread_count = int(dialog.unread_count or 0)
            waiting_on_me = unread_count > 0 or (
                msg is not None and not last_sender_is_me
            )
            archived = getattr(dialog, "folder_id", 0) == 1

            triage_entry = self.triage.get_effective(chat_id, last_message_id)

            results.append(
                {
                    "chat_id": chat_id,
                    "title": title,
                    "username": username,
                    "kind": kind,
                    "unread_count": unread_count,
                    "waiting_on_me": waiting_on_me,
                    "last_sender_is_me": last_sender_is_me,
                    "last_message_id": last_message_id,
                    "last_message_date": last_message_date,
                    "last_message_preview": preview[:220],
                    "archived": archived,
                    "muted": _is_muted(dialog),
                    "pinned": bool(dialog.pinned),
                    "triage_status": triage_entry.get("status") if triage_entry else None,
                    "snoozed_until": (
                        triage_entry.get("snoozed_until") if triage_entry else None
                    ),
                }
            )

        return results

    async def get_messages_invisible(
        self, chat_id: int, limit: int = 30
    ) -> list[dict[str, Any]]:
        """Read-only fetch. NEVER calls send_read_acknowledge (zero read receipts)."""
        client = await self._require_authorized()
        messages = await client.get_messages(chat_id, limit=limit)
        by_id: dict[int, Message] = {m.id: m for m in messages if m is not None}

        items: list[dict[str, Any]] = []
        for msg in reversed(list(messages)):
            if msg is None:
                continue
            sender = await msg.get_sender()
            sender_name = utils.get_display_name(sender) if sender else ""
            media_label = _describe_media(msg)
            reply_to_id = msg.reply_to_msg_id
            reply_preview = None
            if reply_to_id and reply_to_id in by_id:
                replied = by_id[reply_to_id]
                replied_text = (replied.message or "").strip()
                reply_preview = replied_text[:90] or _describe_media(replied)

            items.append(
                {
                    "id": msg.id,
                    "date": (
                        msg.date.astimezone(timezone.utc).isoformat()
                        if msg.date
                        else None
                    ),
                    "text": msg.message or "",
                    "is_me": bool(msg.out),
                    "sender_name": sender_name,
                    "media_label": media_label,
                    "reply_to_id": reply_to_id,
                    "reply_preview": reply_preview,
                }
            )
        return items

    async def send_reply(
        self, chat_id: int, text: str, reply_to: int | None = None
    ) -> dict[str, Any]:
        client = await self._require_authorized()
        cleaned = text.strip()
        if not cleaned:
            raise ValueError("Message cannot be empty.")
        sent = await client.send_message(chat_id, cleaned, reply_to=reply_to)
        # Clear any local snooze/done state after replying
        self.triage.clear(chat_id)
        return {
            "id": sent.id,
            "date": (
                sent.date.astimezone(timezone.utc).isoformat()
                if sent.date
                else datetime.now(timezone.utc).isoformat()
            ),
            "text": sent.message or cleaned,
            "is_me": True,
            "sender_name": self.me["name"] if self.me else "You",
            "media_label": None,
            "reply_to_id": reply_to,
            "reply_preview": None,
        }

    async def mark_as_read(self, chat_id: int) -> None:
        client = await self._require_authorized()
        await client.send_read_acknowledge(chat_id)
