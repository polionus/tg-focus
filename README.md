# tg-focus

A calm, distraction-free local web frontend for triaging Telegram—designed to reduce message overwhelm without sending accidental read receipts.

## Quick Start (One Command)

Requires [uv](https://docs.astral.sh/uv/) and [Node.js](https://nodejs.org/) (used once on first launch to build the UI):

```bash
git clone https://github.com/polionus/tg-focus.git
cd tg-focus
./start.sh
```

*(You can also run `uv run tg-focus` directly.)*

On first launch, **tg-focus** automatically installs dependencies, builds the frontend, starts the local server at **http://127.0.0.1:8787**, and opens your browser:

1. Paste your free Telegram **API ID** & **API Hash** from [my.telegram.org/apps](https://my.telegram.org/apps).
2. Scan the live QR code in Telegram (**Settings → Devices → Link Desktop Device**).

### Optional: macOS Spotlight / Dock Launcher

To launch **tg-focus** with one click from Spotlight (`Cmd+Space` → `tg-focus`) or your Dock—plus a global `tg-focus` terminal command:

```bash
./scripts/install-macos.sh
```

Remove the launcher anytime with `./scripts/uninstall-macos.sh` (keeps your `.env` and `data/` untouched).

---

## Features

- **Calm Filters First** — Defaults to **Humans only** (hiding channels, groups, bots, Saved Messages, and deleted accounts), **Waiting on me** (unread *or* they sent the last message), and **Last 30 days** (`7d` / `30d` / `90d` / `All`).
- **Invisible Previews (Zero Read Receipts)** — Reading any chat fetches history via Telethon without calling `send_read_acknowledge`. Messages stay unread on Telegram unless you explicitly click **Mark read**.
- **Local Snooze & Done** — Snooze chats (`24h`, `3 days`, `7 days`) or clear stale threads locally in `data/triage.json` without touching Telegram. If a "Done" contact sends a new message later, the thread automatically resurfaces.
- **Inline Replies & RTL Support** — Reply directly (including quoting specific messages) with automatic RTL/LTR direction and **Vazirmatn** + **Inter** typography for Persian, Arabic, and English.
- **Dark & Light Themes** — Toggle between obsidian dark mode and crisp light mode from the header.
- **Keyboard Shortcuts** — `/` to search, `j`/`k` or `↑`/`↓` to move between chats, `Enter` to send.
- **100% Local & Private** — Binds strictly to `127.0.0.1`. Your `.env`, session file (`data/tg_focus.session`), and triage state (`data/triage.json`) stay on your machine with `chmod 600` permissions.

## CLI Options

```bash
./start.sh --no-open       # Start without opening the browser
./start.sh --port 9000     # Use a custom port
./start.sh --rebuild       # Force rebuilding the frontend bundle
```

## Development

Run the FastAPI backend and Vite dev server (hot reload) side by side:

```bash
# Terminal 1
uv run tg-focus --no-open

# Terminal 2
cd frontend && npm run dev
```

## Security Notes

- **Never expose `tg-focus` to the public internet.** Keep `TG_FOCUS_HOST=127.0.0.1`.
- `.env`, `*.session`, and `data/` are excluded in `.gitignore`—never commit them.

## License

MIT
