#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${JAVA_HOME:?Set JAVA_HOME to a Java 17 installation}"
: "${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK}"
: "${GAUTE_KEYSTORE:?Set GAUTE_KEYSTORE to the release keystore}"
: "${GAUTE_KEYSTORE_PASSWORD:?Set GAUTE_KEYSTORE_PASSWORD}"
: "${GAUTE_KEY_ALIAS:?Set GAUTE_KEY_ALIAS}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
export CI=1
export NODE_ENV=production
export APP_VARIANT=production
export EXPO_PUBLIC_POSTHOG_ENABLED=false
export GAUTE_ANDROID_ARCHITECTURES="${GAUTE_ANDROID_ARCHITECTURES:-arm64-v8a}"
GAUTE_APK_OUTPUT="${GAUTE_APK_OUTPUT:-artifacts/gaute.apk}"
mkdir -p "$(dirname "$GAUTE_APK_OUTPUT")"
npx expo prebuild --platform android --clean --no-install
cd android
./gradlew :app:assembleRelease "-PreactNativeArchitectures=$GAUTE_ANDROID_ARCHITECTURES" --no-daemon --max-workers=3 -Dorg.gradle.jvmargs='-Xmx4g -XX:MaxMetaspaceSize=1g'
cd ..
cp android/app/build/outputs/apk/release/app-release.apk "$GAUTE_APK_OUTPUT"
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose "$GAUTE_APK_OUTPUT"
sha256sum "$GAUTE_APK_OUTPUT" > "$GAUTE_APK_OUTPUT.sha256"
