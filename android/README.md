# ScreenBridge Android sender foundation

This is the M0/M3 foundation scaffold for the Android sender. It targets Android
14 (API 34), performs manual pairing through Socket.IO, and contains the real
MediaProjection consent/foreground-service lifecycle. WebRTC peer creation,
screen-track publication, SDP offer/answer, and trickled ICE are implemented,
but a real Android 14/browser pair is still required for end-to-end acceptance.

## Toolchain decisions

- Gradle wrapper: 8.7
- Android Gradle Plugin: 8.5.2
- Kotlin Android plugin: 1.9.24
- Kotlin Compose plugin: 2.0.0
- JDK: 17
- `compileSdk` / `targetSdk`: 34
- `minSdk`: 26
- Compose BOM: 2024.06.00

The app declares `INTERNET`, `FOREGROUND_SERVICE`,
`FOREGROUND_SERVICE_MEDIA_PROJECTION`, and `POST_NOTIFICATIONS` for the capture
service lifecycle.

## Build

From `android/`, with the provisioned local toolchain:

```sh
export JAVA_HOME=/home/alvinjauhari/.local/share/screenbridge/jdk
export ANDROID_HOME=/home/alvinjauhari/.local/share/screenbridge/android-sdk
export ANDROID_SDK_ROOT="$ANDROID_HOME"
./gradlew --no-daemon clean assembleDebug
```

Validated APK:

```text
app/build/outputs/apk/debug/app-debug.apk
SHA-256: see the command below (hash is build-output specific)
```

## WebRTC artifact probe

The candidate `io.github.webrtc-sdk:android:125.6422.07` was resolved in a
temporary Gradle probe using the same Gradle/JDK repositories and wrapper:

```text
RESOLVED: android-125.6422.07.aar 43744703 bytes
BUILD SUCCESSFUL
```

It is intentionally **not** an app dependency yet. Resolution alone does not
validate the capturer/encoder API needed by the planned MediaProjection pipeline;
that compatibility work belongs with the capture implementation. No WebRTC
classes or fake source are currently compiled into this application.

## Validation and limitations

Commands run:

```sh
./gradlew --no-daemon clean assembleDebug
sha256sum app/build/outputs/apk/debug/app-debug.apk
adb devices -l
```

The clean debug build passed with the provisioned JDK and API 34 SDK. No Android
device or emulator was attached (`adb devices -l` was empty), so installation,
runtime UI smoke testing, permission-dialog testing, orientation testing, and
MediaProjection testing were not possible. The next implementation must add the
real consent flow, API 34 foreground-service lifecycle, projection cleanup, and
WebRTC video source; none of those are claimed here.
