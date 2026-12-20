#!/bin/bash
# Builds Dash.apk with the Ubuntu Android SDK packages:
#   apt-get install aapt apksigner dalvik-exchange zipalign android-sdk-platform-23
set -eo pipefail
cd "$(dirname "$0")"
export JAVA_TOOL_OPTIONS= _JAVA_OPTIONS=
SDK=/usr/lib/android-sdk/platforms/android-23/android.jar
B=build; rm -rf $B; mkdir -p $B/gen $B/classes
aapt package -f -m -M AndroidManifest.xml -S res -A assets -I $SDK -J $B/gen -F $B/unsigned.apk
javac -nowarn -Xlint:none -source 8 -target 8 -bootclasspath $SDK -d $B/classes $(find src $B/gen -name "*.java")
dalvik-exchange --dex --min-sdk-version=22 --output=$B/classes.dex $B/classes
(cd $B && aapt add unsigned.apk classes.dex >/dev/null)
zipalign -f 4 $B/unsigned.apk $B/aligned.apk
[ -f dash.keystore ] || keytool -genkeypair -keystore dash.keystore -storepass dashdash -keypass dashdash -alias dash \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Dash" >/dev/null 2>&1
apksigner sign --ks dash.keystore --ks-pass pass:dashdash --key-pass pass:dashdash --out Dash.apk $B/aligned.apk
apksigner verify Dash.apk && ls -la Dash.apk
