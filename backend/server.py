from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .telegram_service import ENV_PATH, PROJECT_ROOT, TelegramService

service = TelegramService()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await service.startup()
    try:
        yield
    finally:
        await service.shutdown()


app = FastAPI(title="tg-focus", lifespan=lifespan)


class CredentialsPayload(BaseModel):
    api_id: int = Field(..., gt=0)
    api_hash: str = Field(..., min_length=8)


class TwoFactorPayload(BaseModel):
    password: str = Field(..., min_length=1)


class ReplyPayload(BaseModel):
    text: str = Field(..., min_length=1)
    reply_to: int | None = None


class TriagePayload(BaseModel):
    action: Literal["done", "snooze", "clear"]
    snoozed_until: str | None = None
    last_message_id: int | None = None


@app.get("/api/auth/status")
async def auth_status():
    return await service.get_auth_status()


@app.post("/api/auth/credentials")
async def save_credentials(payload: CredentialsPayload):
    service.save_credentials(payload.api_id, payload.api_hash)
    return await service.start_qr_login()


@app.post("/api/auth/qr/start")
async def start_qr():
    try:
        return await service.start_qr_login()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/auth/2fa")
async def submit_2fa(payload: TwoFactorPayload):
    try:
        return await service.submit_2fa_password(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/dialogs")
async def list_dialogs(limit: int = Query(default=200, ge=20, le=400)):
    try:
        dialogs = await service.list_dialogs(limit=limit)
        return {"dialogs": dialogs}
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/chats/{chat_id}/messages")
async def get_chat_messages(
    chat_id: int, limit: int = Query(default=30, ge=5, le=100)
):
    try:
        messages = await service.get_messages_invisible(chat_id=chat_id, limit=limit)
        return {"messages": messages, "read_receipt_sent": False}
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chats/{chat_id}/reply")
async def send_reply(chat_id: int, payload: ReplyPayload):
    try:
        msg = await service.send_reply(
            chat_id=chat_id, text=payload.text, reply_to=payload.reply_to
        )
        return {"message": msg}
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chats/{chat_id}/mark-read")
async def mark_read(chat_id: int):
    try:
        await service.mark_as_read(chat_id=chat_id)
        return {"ok": True}
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chats/{chat_id}/triage")
async def update_triage(chat_id: int, payload: TriagePayload):
    if payload.action == "done":
        entry = service.triage.mark_done(chat_id, payload.last_message_id)
        return {"triage": entry}
    if payload.action == "snooze":
        if not payload.snoozed_until:
            raise HTTPException(status_code=400, detail="snoozed_until is required.")
        entry = service.triage.snooze(chat_id, payload.snoozed_until)
        return {"triage": entry}
    service.triage.clear(chat_id)
    return {"triage": None}


# Serve production React frontend if built
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")


def main() -> None:
    load_dotenv(ENV_PATH)
    host = os.getenv("TG_FOCUS_HOST", "127.0.0.1")
    port = int(os.getenv("TG_FOCUS_PORT", "8787"))
    print(f"tg-focus running at http://{host}:{port}")
    uvicorn.run(app, host=host, port=port, log_level="warning")


if __name__ == "__main__":
    main()
