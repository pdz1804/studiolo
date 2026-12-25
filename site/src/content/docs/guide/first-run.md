---
title: First run and model key
description: The three-step Get started guide, providers, keys and model profiles.
---

On a new install, a **Get started** panel shows three steps. Each one ticks itself:

1. **Set up a model key.** Add a provider key, or use an Ollama model, in Settings.
2. **Capture your first link.** Paste a page address in the capture field at the top and press **Capture**.
3. **Accept your first draft.** Read it in Inbox and accept it into your Library.

**Skip guide** hides the panel.

Without a model you can still use the Library and the Board, but chat and draft writing are not
available.

## Choose a provider

Open **Settings > Models** and pick where your models come from:

| Provider | Needs a key |
|---|---|
| OpenAI, Anthropic, Google | Yes |
| Ollama, on your own computer | No |
| An OpenAI-compatible server, set in a model profile | If the server asks for one |

A key for your own server is sent to its address with every request, so use only an address you
trust.

Keys are kept in the Windows password store, never in a file.

## Who does what

Agents never name a model. They ask for a **profile**, and you choose what is behind it:

| Profile | Used for |
|---|---|
| `fast` | Everyday chat, and drafts from links |
| `deep` | Harder questions and weekly digests |
| `offline` | Models that run on your computer |

You can add your own profiles. **Test connection** checks that a profile works.

## The first download

The first time it starts, Studiolo downloads a small model (about 120 MB) from Hugging Face. It
helps the assistant pick the right tool, and powers
[search by meaning](/studiolo/guide/library/#search) if you turn that on. It is separate from the
model you chose above.
