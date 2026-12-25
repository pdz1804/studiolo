---
title: Data and privacy
description: Where your data is, what leaves your computer, and what is not protected.
---

Studiolo runs on your computer and listens only on `127.0.0.1`. It has no account and sends no
usage analytics of its own. Its local model runs on Microsoft's ONNX Runtime library, which has
telemetry of its own. Studiolo turns off the telemetry that the library lets an app turn off; the
library may still record a start-up event through Windows diagnostics. Version 0.10.1 and earlier
turn none of it off.

## Where your data is

In the data folder: `%LOCALAPPDATA%\studiolo` by default, or the folder in `STUDIOLO_HOME`.

| Item | Where |
|---|---|
| Notes | Markdown files in `vault` |
| Tasks, chats, history, search index | a SQLite database |
| Chat attachments | `attachments` |
| Database backups | `backups` |
| Provider keys | the Windows password store |

Notes and the database are **not encrypted**. Protect your Windows account and disk.

## What leaves your computer

- **Your model provider.** Chat, drafting, automations and connection tests send text to the
  provider of the profile you chose. That can include your notes, attachments and captured pages.
  With Ollama on your computer, it stays local.
- **Pages you capture.** Studiolo requests the address you give it.
- **Updates.** The desktop app checks GitHub when it starts.
- **One model download.** A small local model comes from Hugging Face the first time.
- **Your coding agent.** What it reads through Studiolo goes wherever that agent sends its context.

## Writes and untrusted text

Text from web pages is treated as data, not instructions. Writes by outside agents, and writes
influenced by web content, wait for your approval, with one exception: a draft is saved to your
Inbox without asking, and becomes a note only if you accept it.

## Limits

Any program running under your Windows account can use the command line as you. Approvals guard
against a misbehaving agent, not against malware. See
[SECURITY.md](https://github.com/pdz1804/studiolo/blob/main/SECURITY.md).
