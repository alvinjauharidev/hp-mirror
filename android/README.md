# Android sender foundation — M0 toolchain audit

**Status:** blocked; no Android project scaffold was added because this environment
cannot build one. This is an environment report, not evidence of an Android build.

## Scope and decisions

- Target remains Android 14 / API 34 as specified by `PRD.md` and `TDD.md`.
- No Kotlin app, Gradle files, wrapper, capture code, or WebRTC dependency is
  added in this change. Without a JDK and Android SDK platform/build tools, a
  scaffold could not be verified as buildable. Adding unvalidated build files
  would give a false impression that the M0 Android acceptance criteria pass.
- WebRTC artifact selection is deferred: there is no working Gradle/JDK/SDK
  toolchain here with which to resolve and validate an Android artifact.
- No Android permissions are declared at this stage.

## Audit performed

From the repository root, the following checks were run:

```sh
command -v java javac gradle adb sdkmanager avdmanager
java -version
javac -version
gradle --version
adb version
env | grep -E 'ANDROID|JAVA|GRADLE'
find /usr/lib/android-sdk -maxdepth 3 -printf '%y %p\n'
adb devices -l
```

Observed results on this host:

| Requirement | Result |
| --- | --- |
| JDK (`java`, `javac`) | Missing; both commands return `command not found`. |
| Gradle / Gradle wrapper | `gradle` is missing and the repository has no `gradlew`. |
| Android SDK | `ANDROID_HOME` and `ANDROID_SDK_ROOT` are unset. `/usr/lib/android-sdk` contains only `platform-tools`; there is no API 34 platform, build-tools, `sdkmanager`, or `avdmanager`. |
| ADB | Present: Android Debug Bridge 1.0.41, version 34.0.4, installed at `/usr/lib/android-sdk/platform-tools/adb`. |
| Device / emulator | None attached; `adb devices -l` lists an empty device list. |
| WebRTC Android artifact | Not resolved or selected; toolchain blocker prevents a meaningful compatibility/build check. |

## Unblocking and next validation

Install a supported JDK, Android SDK command-line tools, Android API 34 platform
and build-tools, then provide a Gradle wrapper for the selected Android Gradle
Plugin/Kotlin versions. Record those versions and validate dependency resolution
before checking in an app scaffold. A connected Android 14 device or API 34
emulator is additionally needed for device smoke tests; it is not needed merely
to compile an app.

After the toolchain is available, the Android M0 gate is to run a clean Gradle
build, verify that the selected WebRTC dependency resolves, and record exact
commands and results. MediaProjection, foreground service, and WebRTC capture
implementation remain later milestone work; this document does not claim any of
those behaviors.
