<h1 align="center">todometry</h1>
<p align="center"><strong>See where your Todoist week went.</strong><br>
Compare your pace, find the projects behind a busy week and see how long tasks take to finish.</p>

<p align="center">
  <a href="#get-started">Get started</a> &nbsp;·&nbsp;
  <a href="#android">Android demo</a> &nbsp;·&nbsp;
  <a href="docs/BUILDING.md">Desktop installers</a> &nbsp;·&nbsp;
  <a href="docs/ARCHITECTURE.md">How it works</a>
</p>

![Desktop Overview showing weekly pace and the distribution of task lifespans](img/dashboard.webp)

**61 tasks added. 67 completed. Which project led the week?** Outdoors accounted
for 18 completions. Learning had the most reschedules. The charts show how
this week compares with previous weeks and how long tasks spent on the list.

All screenshots use the same synthetic history of **1,251 events** across
five projects. The Android demo generates a fresh example relative to today.

## Follow a project through a busy month

![Activity around the Atlas launch with all six event types selected and eight-day smoothing](img/events.webp)

Around the Atlas launch in mid-November, additions slow down as completions
rise. To investigate a pattern like this in your own history:

1. **Events Over Time** — select **1d** for raw counts or increase the smoothing
   span up to **30d**. The default **7d** trend weights nearby days on both sides.
   The latest points can change as new days arrive. Select event types above
   the chart and hover or tap to compare the trend with the daily count.
   The chart opens with additions and completion actions selected.
2. **Activity History** — open a week, day or custom range. Check **Sync coverage**
   to tell a quiet day from a gap in the downloaded history.
3. **Project Timeline** — follow active and archived projects. Use **Project
   Adjustments** to group related work locally without reorganizing Todoist.

<details>
<summary><strong>Why do completion actions and completed tasks differ?</strong></summary>

The activity chart counts actions, including completions later undone.
Reopening a non-recurring task removes its completion from the original
period in completed-task reports. Recurring occurrences count separately.
Forecasts are estimates based on the history available to the app.

</details>

## Get started

| Platform | Start here |
| --- | --- |
| Windows | Run `TodometrySetup.exe` from a [release](https://github.com/mtyrolski/todoist-summary-plugin/releases) that includes it. [Installation guide](docs/windows_installer.md) |
| macOS | Choose the DMG for your Mac’s architecture. The PKG installs the CLI. [Build guide](docs/BUILDING.md) |
| Android | Install a Preview APK and choose **Explore a demo**. [Android builds](docs/ANDROID.md) |
| Source | Follow the [local setup](#run-from-source) below. |

### Run from source

Use Python 3.11–3.13, [uv](https://docs.astral.sh/uv/), Node.js 20.9+ and Make.

```bash
git clone https://github.com/mtyrolski/todoist-summary-plugin.git
cd todoist-summary-plugin
uv sync --locked
npm --prefix frontend ci
make dashboard
```

Open <http://127.0.0.1:3000> and enter your Todoist API token. You can also
copy `.env.example` to `.env` and set `API_KEY`. Select your main projects and
save even if you have only assigned a few. Continue later in **Project
Adjustments → Guided setup**.

**Overview** checks for stale data in the background. You can browse saved
charts during a refresh. **Sync now** starts or joins the same job from
Overview or Activity History. If it fails, the last saved data stays available.

<details>
<summary><strong>Desktop commands and local data</strong></summary>

| Command | Purpose |
| --- | --- |
| `make sync` | Check recent activity |
| `make sync_history` | Also fetch older history available from Todoist |
| `make stop_dashboard` | Stop the local servers |
| `make run_demo` | Run the desktop dashboard with anonymized project names, labels and shifted dates |

Desktop demo mode uses your configured data. Review the screen before sharing.
The offline Android demo uses generated data. Each installation keeps its own
history and settings. See [local paths and upgrades](docs/ARCHITECTURE.md#local-paths-and-compatibility)
before moving files or changing cache locations.

</details>

## Android

<img align="right" width="205" src="img/android.webp" alt="Android demo with 34 completions this week and a weekly pace comparison">

**Take the same charts offline.** The app connects directly to Todoist.
Once synced, saved history is available without a desktop server.

- Start with **Explore a demo** to try the charts without a token.
- Connect your account to start a separate local history.
- Export desktop project adjustments and import them under **Control Panel → Project grouping**.

### Build a Preview APK

With Node.js 20.9+, JDK 17 and Android SDK 36 installed:

```bash
make build_android_preview
adb install -r dist/android/todometry-preview.apk
```

Keep your Preview signing key for future updates.
The [Android workflow](https://github.com/mtyrolski/todoist-summary-plugin/actions/workflows/android.yml)
produces signed Preview APKs on configured branch pushes and a Play bundle
for a published stable release. Google Play submission is manual.

[Build, sign and test on Android →](docs/ANDROID.md)

<br clear="right">

## Development

```bash
npm --prefix frontend exec -- playwright install chromium
make ci
```

[Testing guide](tests/README.md) · [Runtime and storage](docs/ARCHITECTURE.md) ·
[Builds and CI](docs/BUILDING.md) · [MIT license](LICENSE)

todometry is an independent integration. Todoist and Doist are trademarks of
their respective owners. Doist does not sponsor or endorse this project.
