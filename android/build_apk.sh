#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$SDK/build-tools/35.0.0"
PLATFORM="$SDK/platforms/android-36/android.jar"
JDK="$HOME/Library/Application Support/nx2android/toolchains/jdk-21.0.13.1+2/Contents/Home"
export JAVA_HOME="$JDK"
export PATH="$JDK/bin:$PATH"

if [ ! -f res/mipmap-mdpi/ic_launcher.png ]; then
  mkdir -p ../icon res/mipmap-mdpi res/mipmap-hdpi res/mipmap-xhdpi res/mipmap-xxhdpi res/mipmap-xxxhdpi
  [ -f ../icon/AppIcon.icns ] || cp "/Applications/Gemini.app/Contents/Resources/AppIcon.icns" ../icon/AppIcon.icns
  rm -rf ../icon/AppIcon.iconset
  iconutil -c iconset ../icon/AppIcon.icns -o ../icon/AppIcon.iconset
  SRC=../icon/AppIcon.iconset/icon_128x128@2x.png
  sips -z 48 48 "$SRC" --out res/mipmap-mdpi/ic_launcher.png >/dev/null
  sips -z 72 72 "$SRC" --out res/mipmap-hdpi/ic_launcher.png >/dev/null
  sips -z 96 96 "$SRC" --out res/mipmap-xhdpi/ic_launcher.png >/dev/null
  sips -z 144 144 "$SRC" --out res/mipmap-xxhdpi/ic_launcher.png >/dev/null
  sips -z 192 192 "$SRC" --out res/mipmap-xxxhdpi/ic_launcher.png >/dev/null
fi

rm -rf build assets dist
mkdir -p build/classes build/dex assets dist
cp ../src/inject.js assets/inject.js

javac --release 11 -classpath "$PLATFORM" -d build/classes $(find java -name '*.java')

"$BT/d8" --min-api 26 --lib "$PLATFORM" --output build/dex $(find build/classes -name '*.class')

"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -o build/app.unaligned.apk -I "$PLATFORM" --manifest AndroidManifest.xml -R build/res.zip -A assets
(cd build/dex && zip -q -j ../app.unaligned.apk classes.dex)
"$BT/zipalign" -f 4 build/app.unaligned.apk build/app.aligned.apk

KS=geminilite.keystore
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias geminilite -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass android -keypass android -dname "CN=Gemini Lite, O=mijuu" >/dev/null 2>&1
fi

"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --out dist/gemini-lite.apk build/app.aligned.apk
"$BT/apksigner" verify dist/gemini-lite.apk
ls -la dist/gemini-lite.apk
