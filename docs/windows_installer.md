# Install todometry on Windows

This repository ships a Windows packaging pipeline that bundles the Python backend with PyInstaller and the Next.js dashboard with a standalone Node runtime, then builds an MSI via WiX.

## Windows 10 and 11

1. When available, download `TodometrySetup.exe` from GitHub Releases.
   - For managed installations, use `todometry-<version>.msi` with the prerequisites installed.
2. Double-click the installer. Check the source and publisher before continuing.
3. Choose an install directory (default: `C:\Program Files\TodoistAssistant`) and finish the wizard.
   - You can toggle the desktop shortcut.
4. Launch todometry from the Start Menu or Desktop shortcut.
5. On first run you will see a guided setup overlay:
   - Step 1: paste your Todoist API token (validated immediately).
   - Step 2: optional project hierarchy adjustments (map archived projects to parents).
6. You can change the token later in Control Panel -> Settings, and adjust mappings in Project Adjustments.

Manual token setup (optional):
`C:\ProgramData\Todometry\.env` is created on first run. If you prefer, you can edit it directly.
If the `.env` file does not exist yet, run the app once to generate it from
`C:\ProgramData\Todometry\config\.env.template`, then edit the `.env` file.
`C:\ProgramData` is hidden by default; paste it into File Explorer's address bar.

### Silent install / uninstall

```powershell
# Interactive install
msiexec /i todometry-<version>.msi

# Silent install (no UI)
msiexec /i todometry-<version>.msi /qn /norestart

# Install log
msiexec /i todometry-<version>.msi /l*v install.log

# Skip desktop shortcut
msiexec /i todometry-<version>.msi INSTALLDESKTOPSHORTCUT=0

# Silent uninstall
msiexec /x todometry-<version>.msi /qn /norestart
```

### Launch flags

```powershell
& "C:\Program Files\TodoistAssistant\todometry.exe" --no-frontend
& "C:\Program Files\TodoistAssistant\todometry.exe" --api-port 8001 --frontend-port 3001
```

## Settings and data locations

- Install dir: `C:\Program Files\TodoistAssistant`
- Writable data/config: `C:\ProgramData\Todometry`
  - `config\` (YAML configuration)
  - `.env` (created on first launch)
  - `logs\` (runtime logs)

## Installer logs (verbose)

If the installer fails, check the logs in:

- `C:\ProgramData\TodoistAssistant\logs\installer\setup.log`
- `C:\ProgramData\TodoistAssistant\logs\installer\msi.log`
- `C:\ProgramData\TodoistAssistant\logs\installer\vc_redist.log`

These logs are intentionally verbose to help troubleshoot installation issues.

## Uninstall and upgrades

Default uninstall preserves the data directory. Back up your files before
requesting explicit removal. The MSI excludes upgrades from that removal.
See [uninstall behavior](windows_uninstall_behavior.md) and the
[prerequisite and repair checks](windows_prereq_test_matrix.md).

## Building and signing

Follow the [Windows build guide](BUILDING.md#windows-build).
The bootstrapper installs the Visual C++ runtime when required. The packaged
dashboard includes Python and Node.js. The Start Menu shortcut opens
<http://127.0.0.1:3000>.
