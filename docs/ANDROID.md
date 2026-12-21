# Android

The APK bundles the desktop's React components, stylesheet, fonts and Plotly renderer. Gradle stages the Android page and shared sources in `frontend/.next-android/mobile` so static export and desktop builds use separate intermediate files. Java handles Todoist requests, completion accounting, encrypted credentials and the local cache. A computer or Python server is not required; the dashboard and demo work offline.

## Try the offline demo

Choose **Explore a demo** to follow a field guide launch, a quieter week
and a return to regular work. The sample spans nine calendar weeks including
the current one. Each completed task has a creation time so you can compare
task lifespans. Dates move with the device clock. The demo never replaces
the saved account snapshot.

## Build and install

Build requirements: Node.js 20.9+, JDK 17 and Android SDK 36. The app requires Android 8.0+ with an updated Android System WebView; UI tests run on Android 15, 16 and 17.

```bash
sdkmanager 'platforms;android-36' 'build-tools;35.0.0' 'platform-tools'
# Set JAVA_HOME and ANDROID_HOME
make build_android_preview
adb install -r dist/android/todometry-preview.apk
```

`make build_android_preview` installs locked dependencies, runs Java checks, and builds a signed, optimized release APK with WebView debugging disabled. Preview uses `com.todoistassistant.preview`, so it can coexist with the debug app and has separate account data. Back up `~/.local/share/todometry/signing/preview/` (or `ANDROID_PREVIEW_SIGNING_DIR`) privately: its keystore and password are needed to sign compatible updates. If the new default has no signing files, existing files under `~/.local/share/todoist-assistant/signing/preview/` are reused; the build prints the directory in use. `XDG_DATA_HOME` changes the base directory for both defaults. Branch builds reuse a dedicated Preview key. Temporary test keys and different local keys cannot update that installation. Do not uninstall to work around a signature mismatch unless you intend to remove its local data.

If a Preview signing key has been lost, `bash scripts/build_android.sh preview -PpreviewIdSuffix=.preview2` builds a separate installation. It does not transfer the old Preview's local data; connect Todoist again and keep the old installation until its data is no longer needed. Build later updates with the same suffix and backed-up signing key.

`make build_android` builds the debug APK. `make build_android_bundle` builds an optimized AAB at `dist/android/todometry-release.aab`, unsigned unless all four signing variables below are supplied. `ANDROID_VERSION_CODE` overrides the version-derived integer and must increase for each Play upload.

For a signed public bundle, set `ANDROID_SIGNING_STORE_FILE` (absolute keystore path), `ANDROID_SIGNING_STORE_PASSWORD`, `ANDROID_SIGNING_KEY_ALIAS`, and `ANDROID_SIGNING_KEY_PASSWORD` in your local environment or CI secrets. Never commit these values. The release application ID is `com.todoistassistant`, unchanged from existing installations. Android permits an update only when its signing certificate is compatible with the installed app; a normally debug-signed installation cannot be updated with a different release key. Preview has a separate ID and its local data does not transfer to release. CI retains the R8 mapping files alongside the artifacts.

The app targets API 36. Public Play publication still needs an upload key/Play App Signing compatible with any supported prior release, a public privacy policy with publisher contact details, store assets and the Play Console declarations/testing requirements. Preview is for installation and testing; nothing is uploaded automatically.

## CI and release artifacts

GitHub Actions runs the Android checks on pull requests and every push to `main`, `develop`, and `v0.4.2-dev`. After the emulator matrix passes, a signed Preview APK and its mapping are available as a workflow artifact. Configure repository secrets `ANDROID_PREVIEW_KEYSTORE_BASE64`, `ANDROID_PREVIEW_STORE_PASSWORD`, `ANDROID_PREVIEW_KEY_ALIAS`, and `ANDROID_PREVIEW_KEY_PASSWORD` with a dedicated, backed-up Preview key. The same key must be retained for updates; a missing secret fails the push build instead of silently generating an incompatible key. Pull requests and emulator tests use temporary keys.

Publishing a non-prerelease GitHub Release runs the same checks against its tag. Once they pass, the workflow signs the AAB with `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, and `ANDROID_UPLOAD_KEY_PASSWORD`, then attaches the bundle and R8 mapping to the GitHub Release. The tag must match the package version, for example `v0.4.1`; increase the version and confirm its derived version code is greater than every previous Play upload. The upload key must match the Play Console's registered upload certificate. Store the keystore secrets as base64 of the keystore file, never in the repository. This prepares a signed artifact; uploading to Play Console and meeting its release requirements remain separate steps.

## Synchronization and storage

Connect Todoist in **Control Panel**. Android contacts the
[Todoist API](https://developer.todoist.com/api/v1/) directly over HTTPS.
It gets the account identity from `GET /api/v1/user`, then paginates
`projects`, `projects/archived`, `tasks` and `activities` using `results` and
`next_cursor`. Activity windows include `date_from` and exclude `date_to`.

- **First sync** works back to the account join date in three 30-day windows,
  then 90-day windows. If the date is missing or in the future, the app checks
  up to twelve weeks and flags incomplete history.
- **Progress** shows elapsed time and the current operation. With a known join
  date the bar tracks completed windows. An estimate appears after several windows.
- **During refresh**, the previous dashboard or first checkpoint stays visible.
  Later checkpoints are saved to disk. Leaving the screen keeps the sync running.
  Completion, cancellation or failure displays the latest saved data.
- **Later syncs** merge by event ID and reread 24 hours to catch late changes.
  Older delayed events can still be missed. Todoist may limit the available history.

Replacing a token for the same account preserves its history. To switch
accounts, first disconnect and explicitly remove the existing local data.

### Credentials and local files

Android stores the encrypted current and staged tokens in app-private `auth` preferences using an Android Keystore key. The app-private `dashboard-v1.json` snapshot contains activity, tasks, project mappings and a token fingerprint; it is not separately encrypted by the app. The `rules` preferences contain alert labels and dashboard settings, while WebView storage contains view choices, search text, unsaved dashboard settings and grouping selections. Drafts are not applied until saved. Treat all of these as private data. Android cloud backup and device transfer are disabled for this data; moving devices or reinstalling requires reconnecting and rebuilding local history.

Debug builds enable WebView inspection, allowing a connected debugger to inspect screen data, including a token being entered. Preview and release builds request that WebView inspection be disabled; Android userdebug images can override that setting.

A rejected saved token is not retried automatically. Enter a different token to reconnect. If a saved credential cannot be opened, entering the original token can recover a matching snapshot; otherwise the snapshot remains untouched until you explicitly disconnect and remove local data.

The desktop backend uses its own Todoist `API_KEY` environment value or local `.env` file. Its admin routes have no separate user authentication and its normal launcher binds to loopback; CORS does not authenticate local clients. Android never sends its credential to that backend. Keep the desktop API local and protect its environment file with the operating system's file permissions.

## Project grouping

For existing desktop project adjustments, export them from Project Adjustments, transfer the JSON to the phone, and import it under **Control Panel → Project grouping**. The file contains project names. Imported mappings stay with that account and survive refreshes; export and import again after changing them on the computer. Import replaces matching name rules but retains individual project ID rules unless the file includes the same IDs.

Todoist may omit archived projects' parent links, so Android retains links it observed before archiving. In Project grouping, search for a project by its current or recorded previous name and choose an active or archived parent. Choose a specific ID when names are duplicated. Individual rules override name rules for that project; removing an individual rule leaves any existing name rule intact. Project activity does not reliably identify a missing parent, so an unknown relationship needs a manual choice.

## Reading the dashboard

Overview shows completion trends, forecasts, project contributions and charts derived from the history available on the device, including a project timeline. Projects supports search and priority filters; Activity shows recent actions. Control Panel provides alert settings and project grouping. These mobile charts use locally cached data and do not guarantee full parity with desktop analysis. Alert preferences and history remain local to each client.

In Overview, open **Project Timeline** to select a project, filter inclusive dates and inspect recorded activity, effective completions and open tasks. Project IDs keep history attached across renames; current metadata supplies the displayed names and parents. Missing history and unknown project dates are marked rather than treated as inactivity. Android groups dates in the device time zone; the desktop timeline uses UTC, so activity near midnight can appear on different dates.

Overview counts completion events rather than task due dates. Activity and task snapshots can have different refresh times, and interrupted or permission-limited history is marked accordingly. Todoist may restrict how much activity is returned for an account's plan, so a completed backfill does not prove that every historical event was available.

The Activity screen shows the most recent 200 cached events; search applies to that displayed subset. Overview summarizes active tasks labelled `track_habit` for the last complete local Monday–Sunday week, using recorded effective completions and reschedules. Missing or stale history is labelled, and reliability describes only recorded events.

## Device tests

Use a dedicated emulator. **These tests clear app data.** Build the Preview
APK first and connect a single emulator through adb.

```bash
./android/gradlew -p android connectedDebugAndroidTest
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
node --test frontend/tests/device/android-ui.test.cjs
npm --prefix frontend exec -- playwright install android
adb install -r dist/android/todometry-preview.apk
node --test frontend/tests/device/android-release.test.cjs
```

The tests exercise offline rendering, actual/forecast totals, search, the keyboard, rotation and saved settings. CI also installs the optimized Preview APK and checks offline charts, navigation, rotation and disabled debugging without a WebView inspector. It uses 1440×3120/density 560 on Android 15 and 1080×2340/density 420 on Android 16/17, with font scale 130%. The Android 16 Play Store image is a production OS build and verifies that the release WebView inspector is disabled; userdebug OS images force it on. Standard Android emulation does not reproduce Samsung One UI.
