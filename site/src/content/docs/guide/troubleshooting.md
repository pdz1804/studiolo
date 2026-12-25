---
title: Troubleshooting
description: Common problems, the health check and the log files.
---

## Windows blocks the installer

See [Windows SmartScreen](install.md#windows-smartscreen).

## The app says to reinstall

Studiolo checks its own files before starting. After an interrupted update it can show "Reinstall
Studiolo". Install the latest release again; your vault and database are not touched.

## A capture says "No drafting model is set up"

1. Set up the `fast` profile in **Settings > Models** and check it with
   [Test connection](first-run.md#who-does-what).
2. Open **Inbox** and press **Retry** on the capture under **Captures that didn't work**. It is not
   retried by itself.

## A capture fails

Open the Inbox and read the reason under **Captures that didn't work**. Studiolo does not sign in
to sites. Pages over 5 MB, PDFs over 20 MB and local network addresses are refused.

## Runs stop because of the budget

Open **Settings > Usage & budget** and choose **Allow until the end of the month**, or raise the
budget.

## The bookmarklet does nothing

It needs the installed desktop app. If dragging it failed, use **Copy bookmarklet** instead.

## Health check and logs

`studiolo doctor` checks the installed files, the database, migrations and the vault.
**Settings > Coding agents** shows the full path of the installed command.

The desktop app writes `desktop-sidecar.log` (server output) and `desktop-shell.log` (startup
problems) in `%LOCALAPPDATA%\studiolo\logs`.

## Still stuck

[Open an issue](https://github.com/pdz1804/studiolo/issues). Leave keys, tokens and personal notes
out of what you paste.
