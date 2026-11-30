#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

UV_BIN="$(command -v uv || true)"
if [[ -z "$UV_BIN" ]]; then
  for candidate in /opt/homebrew/bin/uv /usr/local/bin/uv "$HOME/.local/bin/uv" "$HOME/.cargo/bin/uv"; do
    if [[ -x "$candidate" ]]; then
      UV_BIN="$candidate"
      break
    fi
  done
fi

if [[ -z "$UV_BIN" ]]; then
  echo "Error: uv not found. Install it first: curl -LsSf https://astral.sh/uv/install.sh | sh" >&2
  exit 1
fi

echo "Syncing dependencies and frontend bundle..."
cd "$ROOT_DIR"
"$UV_BIN" sync --quiet
if [[ ! -f "$ROOT_DIR/frontend/dist/index.html" ]]; then
  (cd "$ROOT_DIR/frontend" && npm install && npm run build)
fi

mkdir -p "$ROOT_DIR/data"
chmod 700 "$ROOT_DIR/data"

# 1. Install CLI wrapper in ~/.local/bin/tg-focus
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/tg-focus" <<EOF
#!/usr/bin/env bash
exec "$UV_BIN" --directory "$ROOT_DIR" run tg-focus "\$@"
EOF
chmod +x "$HOME/.local/bin/tg-focus"
echo "✓ Installed CLI command: ~/.local/bin/tg-focus"

# 2. Create ~/Applications/tg-focus.app (on-demand Spotlight & Dock launcher)
APP_DIR="$HOME/Applications/tg-focus.app"
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"

cat > "$APP_DIR/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>tg-focus</string>
  <key>CFBundleDisplayName</key>
  <string>tg-focus</string>
  <key>CFBundleIdentifier</key>
  <string>com.polionus.tg-focus</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleExecutable</key>
  <string>tg-focus-launcher</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
EOF

ICONSET_DIR="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"
"$UV_BIN" --directory "$ROOT_DIR" run python - "$ICONSET_DIR" <<'PY'
import sys
from pathlib import Path
from PIL import Image, ImageDraw

out_dir = Path(sys.argv[1])
sizes = [16, 32, 64, 128, 256, 512, 1024]

def render(size: int) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(s * 0.06)
    radius = int(s * 0.22)
    draw.rounded_rectangle(
        [pad, pad, s - pad, s - pad],
        radius=radius,
        fill=(14, 17, 23, 255),
        outline=(56, 189, 248, 95),
        width=max(2, s // 64),
    )

    ring_pad = int(s * 0.24)
    draw.ellipse(
        [ring_pad, ring_pad, s - ring_pad, s - ring_pad],
        outline=(243, 245, 248, 235),
        width=max(3, s // 20),
    )

    p1 = (int(s * 0.37), int(s * 0.51))
    p2 = (int(s * 0.465), int(s * 0.605))
    p3 = (int(s * 0.64), int(s * 0.41))
    draw.line([p1, p2, p3], fill=(56, 189, 248, 255), width=max(4, s // 16), joint="curve")

    return img.resize((size, size), Image.Resampling.LANCZOS)

for sz in sizes:
    im = render(sz)
    if sz <= 512:
        im.save(out_dir / f"icon_{sz}x{sz}.png")
    if sz >= 32:
        half = sz // 2
        im.save(out_dir / f"icon_{half}x{half}@2x.png")
PY

if command -v iconutil >/dev/null 2>&1; then
  iconutil -c icns "$ICONSET_DIR" -o "$APP_DIR/Contents/Resources/AppIcon.icns" || true
fi
rm -rf "$(dirname "$ICONSET_DIR")"

cat > "$APP_DIR/Contents/MacOS/tg-focus-launcher" <<EOF
#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:\$HOME/.local/bin:/usr/bin:/bin"
URL="http://127.0.0.1:8787"
LOG_FILE="$ROOT_DIR/data/server.log"

is_up() {
  curl -fsS --max-time 1 "\$URL/api/auth/status" >/dev/null 2>&1
}

if ! is_up; then
  nohup "$UV_BIN" --directory "$ROOT_DIR" run tg-focus --no-open >>"\$LOG_FILE" 2>&1 &
  for _ in \$(seq 1 40); do
    if is_up; then
      break
    fi
    sleep 0.25
  done
fi

open "\$URL"
EOF
chmod +x "$APP_DIR/Contents/MacOS/tg-focus-launcher"
echo "✓ Installed macOS app: ~/Applications/tg-focus.app (launch on demand from Spotlight or Dock)"
