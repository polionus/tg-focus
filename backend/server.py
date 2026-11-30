from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from contextlib import asynccontextmanager
from typing import Literal

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse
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


FRONTEND_DIR = PROJECT_ROOT / "frontend"
FRONTEND_DIST = FRONTEND_DIR / "dist"


def _mount_frontend() -> None:
    if not (FRONTEND_DIST / "index.html").exists():
        return
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        # Avoid duplicate mount if called twice
        if not any(getattr(r, "name", None) == "assets" for r in app.routes):
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")


_mount_frontend()


@app.get("/{full_path:path}")
async def serve_spa(full_path: str):
    index_file = FRONTEND_DIST / "index.html"
    if not index_file.exists():
        return HTMLResponse(
            "<h2>tg-focus frontend is not built yet.</h2>"
            "<p>Run <code>cd frontend &amp;&amp; npm install &amp;&amp; npm run build</code> "
            "or start via <code>./start.sh</code>.</p>",
            status_code=503,
        )
    candidate = FRONTEND_DIST / full_path
    if full_path and candidate.exists() and candidate.is_file():
        return FileResponse(candidate)
    return FileResponse(index_file)


def _is_already_running(url: str, timeout: float = 0.7) -> bool:
    try:
        with urllib.request.urlopen(f"{url}/api/auth/status", timeout=timeout) as resp:
            return resp.status == 200
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def _ensure_frontend_built(force_rebuild: bool = False) -> None:
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists() and not force_rebuild:
        return

    npm = shutil.which("npm")
    if not npm:
        print(
            "Error: frontend/dist is not built and `npm` was not found in PATH.\n"
            "Install Node.js (https://nodejs.org) and run `tg-focus` again.",
            file=sys.stderr,
        )
        sys.exit(1)

    print("First-time setup: building tg-focus frontend...")
    node_modules = FRONTEND_DIR / "node_modules"
    if not node_modules.exists():
        lockfile = FRONTEND_DIR / "package-lock.json"
        install_cmd = [npm, "ci"] if lockfile.exists() else [npm, "install"]
        subprocess.run(install_cmd, cwd=FRONTEND_DIR, check=True)

    subprocess.run([npm, "run", "build"], cwd=FRONTEND_DIR, check=True)
    _mount_frontend()


def _open_browser_when_ready(url: str) -> None:
    def _worker() -> None:
        deadline = time.monotonic() + 15.0
        while time.monotonic() < deadline:
            if _is_already_running(url, timeout=0.5):
                webbrowser.open(url)
                return
            time.sleep(0.25)

    threading.Thread(target=_worker, daemon=True).start()


def main() -> None:
    load_dotenv(ENV_PATH)

    parser = argparse.ArgumentParser(
        prog="tg-focus",
        description="Run the local tg-focus Telegram triage web app.",
    )
    parser.add_argument(
        "--host",
        default=os.getenv("TG_FOCUS_HOST", "127.0.0.1"),
        help="Host to bind (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.getenv("TG_FOCUS_PORT", "8787")),
        help="Port to bind (default: 8787)",
    )
    parser.add_argument(
        "--no-open",
        action="store_true",
        help="Do not automatically open the browser",
    )
    parser.add_argument(
        "--rebuild",
        action="store_true",
        help="Force rebuilding the frontend before starting",
    )
    args = parser.parse_args()

    url = f"http://{args.host}:{args.port}"
    should_open = not args.no_open and os.getenv("TG_FOCUS_NO_OPEN") != "1"

    # If already running, just open the browser instead of failing with port-in-use
    if not args.rebuild and _is_already_running(url):
        print(f"tg-focus is already running at {url}")
        if should_open:
            webbrowser.open(url)
        return

    _ensure_frontend_built(force_rebuild=args.rebuild)

    print(f"tg-focus running at {url}")
    if should_open:
        _open_browser_when_ready(url)

    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
