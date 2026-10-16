#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export JAVA_HOME="${JAVA_HOME:-/home/stef/.local/share/pils-oslo-tools/jdk-17.0.20.1+1}"
export ANDROID_HOME="${ANDROID_HOME:-/home/stef/.local/share/pils-oslo-tools/sdk}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-/dev/shm/gautesbeercorner-gradle}"
export PILS_STORE_PASSWORD
PILS_STORE_PASSWORD="$(cat /home/stef/.local/share/pils-oslo/signing/password)"
export CI=1
export NODE_ENV=production
mkdir -p artifacts
# SDK 57 does not track app source as an input of this task. Refresh the
# embedded update ID/time so a new APK outranks previously cached OTA bundles.
npx expo prebuild --platform android --no-install --no-clean
rm -f android/app/build/generated/assets/createReleaseUpdatesResources/app.manifest
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64 --no-daemon --max-workers=3 -Dorg.gradle.jvmargs='-Xmx4g -XX:MaxMetaspaceSize=1g'
cd ..
cp android/app/build/outputs/apk/release/app-release.apk artifacts/gautesbeercorner.apk
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose artifacts/gautesbeercorner.apk
sha256sum artifacts/gautesbeercorner.apk > artifacts/gautesbeercorner.apk.sha256
