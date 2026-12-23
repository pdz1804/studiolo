import { SettingsLayout } from "./settings-layout";

/** The browser bookmarklet: opens a capture for the current http or https page. */
export function captureBookmarklet(): string {
  return (
    "javascript:(function(){" +
    "if(location.protocol==='http:'||location.protocol==='https:')" +
    "location.href='studiolo://capture?url='+encodeURIComponent(location.href)" +
    "})()"
  );
}

export function BrowserPage() {
  return (
    <SettingsLayout>
      <div className="settings-page">
        <header className="settings-intro">
          <h2 className="settings-title">Browser</h2>
          <p className="muted">Save the page you are reading into Studiolo.</p>
        </header>
        <section
          className="settings-card settings-card-pad"
          aria-labelledby="browser-bookmarklet-h"
        >
          <h3 id="browser-bookmarklet-h">Save from your browser</h3>
          <p className="muted sm">
            Drag this link to your bookmarks bar. On a web page, click it to open Studiolo with the
            page address in the capture field. Nothing is captured until you press Capture.
          </p>
          <p>
            <a
              id="save-from-browser"
              href="#save-from-browser"
              ref={(node) => {
                if (node) node.setAttribute("href", captureBookmarklet());
              }}
              className="settings-bookmarklet"
              draggable
            >
              Save to Studiolo
            </a>
          </p>
        </section>
      </div>
    </SettingsLayout>
  );
}
