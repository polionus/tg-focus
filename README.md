# tg-focus

A calm, distraction-free Telegram triage web app—**100% browser-only, zero install, zero backend**.

👉 **Open it directly:** **https://polionus.github.io/tg-focus/**

---

## How to Start (GUI — Zero Terminal)

1. Open **https://polionus.github.io/tg-focus/**.
2. Enter your free Telegram **API ID** & **API Hash** from [my.telegram.org/apps](https://my.telegram.org/apps) (*API development tools*).
3. Scan the live QR code in Telegram (**Settings → Devices → Link Desktop Device**).

Everything connects directly from your browser to Telegram over encrypted WebSockets (`wss://` via GramJS). Your credentials, session, and Snooze/Done triage state are stored **only in your browser's `localStorage`**—there is no backend server.

---

## Features

- **Calm Filters First** — Opens directly to **Humans only** (hiding channels, groups, bots, Saved Messages, and deleted accounts), **Waiting on me** (unread *or* they spoke last), and **Last 30 days** (`7d` / `30d` / `90d` / `All`).
- **Invisible Previews (Zero Read Receipts)** — Reading any chat fetches messages without sending read receipts. Messages remain unread on Telegram unless you explicitly click **Mark read**.
- **Local Snooze & Done** — Snooze chats (`24h`, `3 days`, `7 days`) or clear stale/closed threads locally without touching Telegram. If a "Done" contact sends a new message later, the thread automatically resurfaces.
- **Inline Replies & RTL Support** — Reply directly (including quoting specific messages) with automatic RTL/LTR direction and **Vazirmatn** + **Inter** typography for Persian, Arabic, and English.
- **Dark & Light Themes** — Switch themes anytime from the header.
- **Keyboard Shortcuts** — `/` to search, `j`/`k` or `↑`/`↓` to navigate chats, `Enter` to send.

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

## Privacy & Security

- **No backend:** All traffic goes directly from your browser to Telegram's official MTProto WebSocket servers.
- **Local storage only:** Your API credentials, Telegram `StringSession`, and Snooze/Done state stay in your browser's `localStorage`. Click the **Sign out** icon in the top-right corner anytime to clear your browser session.

## License

MIT
