# tg-focus

A calm, distraction-free local web frontend for triaging Telegram—designed to reduce message overwhelm without sending accidental read receipts.

## Features

- **Calm Filters First** — Defaults to **Humans only** (hiding channels, groups, bots, Saved Messages, and deleted accounts), **Waiting on me** (unread *or* they sent the last message), and **Last 30 days** (`7d` / `30d` / `90d` / `All time`).
- **Invisible Previews (Zero Read Receipts)** — Opening and reading any chat fetches history via Telethon without calling `send_read_acknowledge`. Messages stay unread on Telegram unless you explicitly click **Mark read**.
- **Local Snooze & Done / Let Go** — Snooze chats (`24h`, `3 days`, `7 days`) or mark stale/closed threads **Done** locally in `data/triage.json` without touching Telegram. If a "Done" contact sends a *new* message later, the thread automatically resurfaces.
- **Inline Replies & RTL Support** — Reply directly (including replying to specific messages) with automatic RTL/LTR direction (`dir="auto"`) for Persian, Arabic, and English.
- **Live In-Browser QR Login** — First launch displays an auto-refreshing Telegram QR code (with 2FA cloud password support) directly in the browser.
- **100% Local & Private** — Runs strictly on `127.0.0.1`. Your Telegram credentials (`.env`), session file (`data/tg_focus.session`), and triage state (`data/triage.json`) stay on your machine with `chmod 600` permissions.

## Prerequisites

- Python 3.10+ & [uv](https://docs.astral.sh/uv/)
- Node.js 20+ (only needed to build or edit the frontend)
- Free Telegram API credentials (`TELEGRAM_API_ID` & `TELEGRAM_API_HASH`) from [my.telegram.org/apps](https://my.telegram.org/apps)

## Quick Start

```bash
# 1. Install backend & build frontend
uv sync
cd frontend && npm install && npm run build && cd ..

# 2. Run locally (serves both API and UI on http://127.0.0.1:8787)
uv run tg-focus
```

Open **http://127.0.0.1:8787** in your browser:
1. Enter your Telegram `API ID` and `API Hash` (or put them in `.env` based on `.env.example`).
2. Scan the live QR code in Telegram (**Settings → Devices → Link Desktop Device**).

## Development

Run the FastAPI backend and Vite dev server (with hot reload) side by side:

```bash
# Terminal 1
uv run tg-focus

# Terminal 2
cd frontend && npm run dev
```

## Security Notes

- **Never expose `tg-focus` to the public internet.** Keep `TG_FOCUS_HOST=127.0.0.1`.
- `.env`, `*.session`, and `data/` are excluded in `.gitignore`—never commit them.

## License

MIT
