# Building & CI

For installation, see the [Windows guide](windows_installer.md) or [Android guide](ANDROID.md).

Publication still requires product and native upgrade validation. Windows and macOS publishing
jobs require an explicit `publish` input on a tag and check identity and web
architecture. See the [draft release notes](releases/v0.4.1.md).

The Homebrew formula's source archive checksum must be verified and updated
against the final release tag before distribution. CI uses a locally generated
archive for its Homebrew smoke test and does not validate the remote checksum.

The macOS app bundle is now named `todometry.app` and keeps the existing bundle
identifier. A manually installed `TodoistAssistant.app` may remain alongside
it; verify the new app and retained data before removing the old bundle.

## Build outputs
- Android builds under `dist/android/` include a debug APK, Preview APK and release AAB. See [Android signing and distribution](ANDROID.md).
- Windows: `dist/windows/`
  - `TodometrySetup.exe` (Burn bootstrapper used by end users)
  - `todometry-<version>.msi` (raw MSI for deployment and automation)
- macOS: `dist/macos/`
  - `todometry.app` (app bundle)
  - `todometry-<version>.pkg` and `todometry-<version>.dmg` from local scripts
  - `todometry-<version>-macos-<arch>.pkg` and `todometry-<version>-macos-<arch>.dmg` from CI/release runs that pass `--output-suffix macos-<arch>`

## Windows build

### Structure
- `scripts/build_windows.py` orchestrates the full Windows build.
- PyInstaller spec: `packaging/pyinstaller/todometry.spec`
- MSI authoring: `windows/installer/*.wxs`
- Burn bundle: `windows/bootstrapper/bundle.wxs`
- Bootstrapper license: `windows/bootstrapper/license.rtf`

### Commands
```powershell
uv sync --locked --group build
uv run python -m scripts.build_windows
```

Optional flags:
- `--no-dashboard` (skip Next.js dashboard packaging)
- `--node-version 20.11.1` (pin Node runtime bundled into the app)

### Requirements
- Windows 10/11 or Windows Server runner
- WiX Toolset v3.14 (candle/light)
- Node.js 20.9+ (if including dashboard)
- Python 3.11 + uv

### Signing Windows builds

For local signing, set `WINDOWS_SIGNING_CERTIFICATE` to a **PFX file path**
and supply `WINDOWS_SIGNING_CERTIFICATE_PASSWORD` through the environment.
For GitHub Actions, the certificate secret holds the **base64-encoded PFX**.
The workflow decodes it and passes the temporary path to the build script.
Optional overrides are `WINDOWS_SIGNING_TIMESTAMP_URL` and `WINDOWS_SIGNTOOL_PATH`.
The script signs the application executable, MSI and setup bootstrapper.

## macOS build (pkg + app + dmg)

### Structure
- App bundle: `scripts/build_macos_app.sh`
- CLI pkg: `scripts/build_macos_pkg.sh`
- DMG: `scripts/build_macos_dmg.sh`
- Packaging scripts: `packaging/macos/scripts/`

### Commands
```bash
make build_macos_pkg
make build_macos_app
make build_macos_dmg
```

The pkg and dmg scripts write versioned artifacts into `dist/macos/`; the release workflow adds the `macos-<arch>` suffix so arm64 and x86_64 assets stay separate.

### Requirements
- macOS runner
- Xcode command line tools (for `pkgbuild`, `productbuild`, `hdiutil`)
- Node.js 20.9+ (for the app dashboard)
- Python 3.11 + uv

### Code signing (optional)
- App signing: `MACOS_APP_SIGN_IDENTITY`
- Installer signing: `MACOS_INSTALLER_SIGN_IDENTITY`

## CI workflows

- [Android](../.github/workflows/android.yml) tests the app on emulators,
  builds Preview APKs on configured branch pushes and attaches the signed Play
  bundle and mapping file to stable releases.

- `/.github/workflows/windows-installer.yml`
  - Builds MSI + `TodometrySetup.exe`
  - Runs smoke tests (silent install, launch, uninstall)
  - Optionally signs artifacts when signing secrets are present

- `/.github/workflows/macos-installer.yml`
  - Matrix build for `macos-15` (arm64) and `macos-15-intel` (x86_64)
  - Builds pkg/app/dmg and runs macOS installer tests
  - Passes `--output-suffix macos-<arch>` so published pkg/dmg assets are architecture-specific
  - Publishes per-arch artifacts

- `/.github/workflows/ci.yml`
  - Runs `make ci-python` and `make ci-frontend`, including the wheel smoke test

The installer workflows also run for relevant pull requests. Desktop publication requires
an explicit manual dispatch on a tag with `publish` enabled. Native installer
smoke tests install and uninstall system packages, so run them only on a disposable
runner. The frozen-app smoke uses synthetic legacy data in a temporary directory.

## Common failure points
- WiX schema errors: ensure bundle/installer authoring is valid for WiX v3.14.
- Node/npm flakiness: CI uses `npm ci` with cache; app build scripts retry downloads and builds.
