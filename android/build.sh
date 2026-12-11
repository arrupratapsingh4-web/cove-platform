#!/usr/bin/env bash
# Builds Cove.apk (native Android app) with the Android SDK build tools only:
# aapt2 -> javac -> d8 -> zipalign -> apksigner. No Gradle, no AndroidX.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
TC="${COVE_TOOLCHAIN:-/tmp/covebuild}"
OUT="$ROOT/build"
KS="${COVE_KEYSTORE:-$ROOT/cove-native.jks}"
KS_PASS="${COVE_KEYSTORE_PASS:-cove-native-2026}"
APK_NAME="${COVE_APK_NAME:-Cove.apk}"

JDK="$(ls -d "$TC"/jdk-* 2>/dev/null | head -1 || true)"
[ -n "$JDK" ] && [ -x "$JDK/bin/javac.exe" ] || { echo "FAIL: no JDK under $TC"; exit 1; }
SDK="$TC/sdk"
BT="$SDK/build-tools-34"
AJAR="$SDK/platform-34/android.jar"
[ -f "$BT/aapt2.exe" ] || { echo "FAIL: aapt2 missing in $BT"; exit 1; }
[ -f "$AJAR" ] || { echo "FAIL: android.jar missing in $SDK/platform-34"; exit 1; }
command -v python >/dev/null 2>&1 || { echo "FAIL: python not found"; exit 1; }

JAVA="$JDK/bin/java.exe"
JAVAC="$JDK/bin/javac.exe"

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/res"
cp -R "$ROOT/res/." "$OUT/res/"
if [ -n "${COVE_BASE_URL:-}" ]; then
  echo "== config base url ($COVE_BASE_URL)"
  python - "$OUT/res/values/config.xml" "$COVE_BASE_URL" << 'PY'
import sys, xml.sax.saxutils as sx
path, url = sys.argv[1], sys.argv[2].strip().rstrip("/")
with open(path, "w", encoding="utf-8") as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n')
    f.write(f'    <string name="cove_base_url" translatable="false">{sx.escape(url)}</string>\n')
    f.write('</resources>\n')
PY
fi

echo "== aapt2 compile"
"$BT/aapt2.exe" compile --dir "$OUT/res" -o "$OUT/res.zip"

echo "== aapt2 link"
"$BT/aapt2.exe" link \
  -o "$OUT/base.apk" \
  -I "$AJAR" \
  --manifest "$ROOT/AndroidManifest.xml" \
  --min-sdk-version 21 \
  --target-sdk-version 34 \
  --java "$OUT/gen" \
  "$OUT/res.zip"

echo "== javac"
# javac.exe is a native binary: the @file list needs Windows paths.
find "$ROOT/src" "$OUT/gen" -name '*.java' | while read -r file; do cygpath -w "$file"; done > "$OUT/sources.txt"
if ! "$JAVAC" -source 8 -target 8 -nowarn -bootclasspath "$AJAR" \
      -d "$OUT/classes" @"$OUT/sources.txt" > "$OUT/javac.log" 2>&1; then
  cat "$OUT/javac.log"
  exit 1
fi
cat "$OUT/javac.log"

# The d8 shipped with build-tools 34 predates JDK 21 bytecode support; prefer a
# newer one when it is present.
D8_JAR="${COVE_D8_JAR:-}"
if [ -z "$D8_JAR" ]; then
  if [ -f "$TC/sdkbt36/android-16/lib/d8.jar" ]; then
    D8_JAR="$TC/sdkbt36/android-16/lib/d8.jar"
  else
    D8_JAR="$BT/lib/d8.jar"
  fi
fi

echo "== d8 ($D8_JAR)"
# D8.exe is a native binary like javac: pass one @file of Windows paths.
# Piping through xargs can split the growing class list into several D8 runs,
# each of which overwrites classes.dex with only its own batch.
find "$OUT/classes" -name '*.class' | while read -r file; do cygpath -w "$file"; done > "$OUT/classes.txt"
"$JAVA" -cp "$D8_JAR" com.android.tools.r8.D8 \
    --release --min-api 21 --lib "$AJAR" --output "$OUT/dex" @"$OUT/classes.txt"

echo "== package"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
python "$ROOT/add_dex.py" "$OUT/unsigned.apk" "$OUT/dex/classes.dex"

"$BT/zipalign.exe" -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

if [ ! -f "$KS" ]; then
  echo "== keystore"
  "$JDK/bin/keytool.exe" -genkeypair -keystore "$KS" -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -alias cove -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Cove, O=Cove, C=US" >/dev/null 2>&1
fi

ALIAS="${COVE_KEY_ALIAS:-}"
if [ -z "$ALIAS" ]; then
  ALIAS="$("$JDK/bin/keytool.exe" -list -keystore "$KS" -storepass "$KS_PASS" 2>/dev/null \
    | grep 'PrivateKeyEntry' | head -1 | sed 's/,.*//' | tr -d '\r')"
fi
[ -n "$ALIAS" ] || { echo "FAIL: no key alias in $KS"; exit 1; }

KEY_PASS="${COVE_KEY_PASS:-$KS_PASS}"

echo "== sign (alias $ALIAS)"
"$JAVA" -jar "$BT/lib/apksigner.jar" sign \
  --ks "$KS" --ks-pass "pass:$KS_PASS" --key-pass "pass:$KEY_PASS" --ks-key-alias "$ALIAS" \
  --out "$ROOT/../$APK_NAME" "$OUT/aligned.apk"

"$JAVA" -jar "$BT/lib/apksigner.jar" verify "$ROOT/../$APK_NAME"
ls -l "$ROOT/../$APK_NAME"
echo "OK: $ROOT/../$APK_NAME"
