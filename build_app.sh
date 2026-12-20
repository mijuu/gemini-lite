#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"

cargo build --release "$@"

if [ ! -f icon/AppIcon.icns ]; then
  mkdir -p icon
  cp "/Applications/Gemini.app/Contents/Resources/AppIcon.icns" icon/AppIcon.icns
fi

APP="dist/Gemini Lite.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp target/release/gemini-lite "$APP/Contents/MacOS/gemini-lite"
cp icon/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Gemini Lite</string>
  <key>CFBundleDisplayName</key><string>Gemini Lite</string>
  <key>CFBundleIdentifier</key><string>io.github.mijuu.geminilite</string>
  <key>CFBundleExecutable</key><string>gemini-lite</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
PLIST

codesign --force --sign - "$APP"
echo "APP: $PWD/$APP"
