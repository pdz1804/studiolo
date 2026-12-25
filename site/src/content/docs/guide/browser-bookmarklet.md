---
title: Browser bookmarklet
description: Send the page you are reading to the capture field in the desktop app.
---

The bookmarklet puts the address of the page you are on into Studiolo's capture field. It uses the
`studiolo://` link, which the **desktop app** registers when you install it.

1. Open **Settings > Browser**.
2. Drag **Save to Studiolo** to your browser's bookmarks bar. If dragging does not work, press
   **Copy bookmarklet** and paste the code as the address of a new bookmark.
3. On any web page, click the bookmark. Studiolo opens with the address filled in.
4. Press **Capture**. Nothing is saved before this.

Dragging from the desktop app window into a browser has not been tested.

Only `http` and `https` addresses up to 2,000 characters are accepted. Other tools can use the same
link: `studiolo://capture?url={url}`, with the address URL-encoded.
