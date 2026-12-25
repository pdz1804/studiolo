---
title: Capture and the Inbox
description: Turn a web page into a draft, check its claims, and decide what becomes a note.
---

## Capture a page

Paste an `http` or `https` address in the capture field at the top and press **Capture**. Studiolo
fetches the page, keeps a copy of its text, and the Distiller agent drafts a note from it. The
draft appears in **Inbox**. Drafting needs a [model](/studiolo/guide/first-run/).

A capture that fails stays in Inbox under **Captures that didn't work**, where you can retry or
dismiss it, and bring a dismissed one back.

Capture reads web pages and plain text up to 5 MB, and PDFs up to 20 MB; anything larger is
refused. Studiolo does not sign in to sites, so a page behind a login cannot be read as you see it.
Addresses on your own machine or local network are refused.

## Decide in the Inbox

![The Inbox with a draft from an outside agent and the Reject, Edit and Accept buttons](../../../assets/shots/inbox-oli.png)

The Inbox holds drafts from captured links, from the weekly digest and from outside agents.
**Nothing reaches your Library until you accept it.**

A draft shows its stored source page beside it, its tags, its recall questions and its claim
checks. You can pick a collection before you accept.

| Key | Does |
|---|---|
| `A` | Accept the draft as it stands and move to the next one |
| `E` | Open the edit panel. Nothing is saved yet |
| `R` | Reject the draft. This cannot be undone |

The keys do nothing while you type or while a dialog is open.

## Claim checks

The Distiller lists key claims, each with a quote from the page.

- **Verified**: the quote appears exactly in the stored page text.
- **Flagged**: it does not, or there is no stored page to check against.

A claim can be flagged and still be right, for example if the model changed one word. Drafts from
outside agents have no stored page, so all their claims are flagged. Studiolo shows no model
confidence score.
