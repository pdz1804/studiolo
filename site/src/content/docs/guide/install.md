---
title: Install
description: Download the Windows installer, check it, and get past the SmartScreen warning.
---

## Download and run

1. Open the [latest release](https://github.com/pdz1804/studiolo/releases/latest).
2. Download `Studiolo_<version>_x64-setup.exe`.
3. Run it. It installs for your user account only, so it does not ask for administrator rights.

Studiolo installs into `%LOCALAPPDATA%\Studiolo`, which is also its default data folder.

## Windows SmartScreen

The installer is not code-signed yet, so Windows may show "Windows protected your PC". Choose
**More info**, then **Run anyway**.

## Check the download

Each release also publishes a `.sha256` file next to the installer. In PowerShell, in the folder
with the download:

```powershell
(Get-FileHash .\Studiolo_<version>_x64-setup.exe -Algorithm SHA256).Hash.ToLowerInvariant()
```

The result must match the first field of the `.sha256` file. If it does not, delete the file and
download it again from the release page.

## Updates

The desktop app checks GitHub for a newer signed release when it starts, and installs it without
asking. It does not show release notes in the app; read them on the
[releases page](https://github.com/pdz1804/studiolo/releases).

## Uninstall

Uninstalling removes the app's own files. The data folder, with your notes and database, stays
unless it is empty.

## Run from source

There is no installer for macOS or Linux. To run the app from source instead, see the
[development guide](https://github.com/pdz1804/studiolo/blob/main/docs/development.md).
