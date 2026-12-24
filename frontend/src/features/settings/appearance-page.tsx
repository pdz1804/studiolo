import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { type Appearance, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { SettingsLayout } from "./settings-layout";
import "./appearance.css";

export type Look = Required<Appearance>;

export const DEFAULT_LOOK: Look = {
  theme: "oli",
  ink: "tim",
  title_font: "hand",
  text_font: "sans",
  text_size: "m",
  spacing: "c",
  grid_paper: "on",
};

export const appearanceKey = ["settings", "appearance"] as const;

const THEMES = [
  { id: "oli", name: "Vở Ô Li", sub: "Today’s look" },
  { id: "nga", name: "Giấy ngà", sub: "Warm ivory paper" },
  { id: "la", name: "Xanh lá", sub: "Soft green paper" },
  { id: "bang", name: "Bảng đen", sub: "Dark, for the evening" },
] as const;

const INKS = [
  { id: "tim", name: "Purple" },
  { id: "xanh", name: "Blue" },
  { id: "la", name: "Green" },
] as const;

const TITLE_FONTS = [
  { id: "hand", name: "Handwriting" },
  { id: "sans", name: "Plain" },
] as const;

const TEXT_FONTS = [
  { id: "sans", name: "Plain" },
  { id: "serif", name: "Book" },
] as const;

const SIZES = [
  { id: "s", name: "Small" },
  { id: "m", name: "Normal" },
  { id: "l", name: "Large" },
] as const;

const SPACES = [
  { id: "c", name: "Comfortable" },
  { id: "t", name: "Compact" },
] as const;

const GRIDS = [
  { id: "on", name: "Show" },
  { id: "off", name: "Hide" },
] as const;

const SIZE_PX = { s: "14px", m: "15px", l: "17.5px" } as const;

function complete(data: Appearance | undefined): Look | null {
  if (!data) return null;
  return {
    theme: data.theme ?? DEFAULT_LOOK.theme,
    ink: data.ink ?? DEFAULT_LOOK.ink,
    title_font: data.title_font ?? DEFAULT_LOOK.title_font,
    text_font: data.text_font ?? DEFAULT_LOOK.text_font,
    text_size: data.text_size ?? DEFAULT_LOOK.text_size,
    spacing: data.spacing ?? DEFAULT_LOOK.spacing,
    grid_paper: data.grid_paper ?? DEFAULT_LOOK.grid_paper,
  };
}

export function applyAppearance(look: Look) {
  const root = document.documentElement;
  root.setAttribute("data-theme", look.theme);
  root.setAttribute("data-ink", look.ink);
  root.setAttribute("data-title-font", look.title_font);
  root.setAttribute("data-text-font", look.text_font);
  root.setAttribute("data-text-size", look.text_size);
  root.setAttribute("data-spacing", look.spacing);
  root.setAttribute("data-grid-paper", look.grid_paper);
}

/** Keeps the saved look on `<html>` on every screen, including after a reload. */
export function AppearanceSync() {
  const saved = useQuery({ queryKey: appearanceKey, queryFn: api.appearance });
  useEffect(() => {
    const look = complete(saved.data);
    if (look) applyAppearance(look);
  }, [saved.data]);
  return null;
}

export function AppearancePage() {
  const client = useQueryClient();
  const saved = useQuery({ queryKey: appearanceKey, queryFn: api.appearance });
  const [chosen, setChosen] = useState<Look | null>(null);
  const savedLook = complete(saved.data);
  const current = chosen ?? savedLook ?? DEFAULT_LOOK;
  const save = useMutation({ mutationFn: (look: Look) => api.setAppearance(look) });

  useEffect(() => {
    const look = complete(saved.data);
    if (look) applyAppearance(look);
  }, [saved.data]);

  const error = saved.error ?? save.error;
  const disabled = (!savedLook && chosen === null) || save.isPending;

  function choose(changes: Partial<Look>) {
    const next = { ...current, ...changes };
    setChosen(next);
    applyAppearance(next);
    save.mutate(next, {
      onSuccess: (data) => {
        client.setQueryData(appearanceKey, data);
      },
      onError: () => {
        const fallback = complete(saved.data) ?? DEFAULT_LOOK;
        setChosen(fallback);
        applyAppearance(fallback);
      },
    });
  }

  const pad = current.spacing === "c" ? "22px" : "12px";
  const gap = current.spacing === "c" ? "14px" : "7px";

  return (
    <SettingsLayout>
      <div className="appearance-settings">
        <header className="appearance-intro">
          <h2 className="appearance-title">Appearance</h2>
          <p className="muted">Changes show at once. The preview stays in view while you choose.</p>
        </header>
        {error && (
          <p className="err" role="alert">
            {toApiError(error).message}
          </p>
        )}
        <div className="appearance-layout">
          <div className="appearance-controls">
            <section className="appearance-theme-section" aria-labelledby="appearance-theme-h">
              <h3 id="appearance-theme-h" className="sr">
                Theme
              </h3>
              <div className="theme-choices">
                {THEMES.map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    className="theme-choice"
                    aria-pressed={current.theme === theme.id}
                    disabled={disabled}
                    onClick={() => choose({ theme: theme.id })}
                  >
                    <span className="theme-swatch" data-theme-preview={theme.id} aria-hidden="true">
                      <span className="theme-swatch-side" />
                      <span className="theme-swatch-margin" />
                      <span className="theme-swatch-page">
                        <span className="theme-swatch-title" />
                        <span className="theme-swatch-line" />
                        <span className="theme-swatch-line short" />
                      </span>
                    </span>
                    <span>
                      <span className="theme-name">{theme.name}</span>
                      <br />
                      <span className="muted sm">{theme.sub}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <div className="appearance-options">
              <section className="appearance-option" aria-labelledby="appearance-ink-h">
                <h3 id="appearance-ink-h">Ink colour</h3>
                <div className="appearance-choices">
                  {INKS.map((ink) => (
                    <button
                      key={ink.id}
                      type="button"
                      className="btn appearance-choice"
                      aria-pressed={current.ink === ink.id}
                      disabled={disabled}
                      onClick={() => choose({ ink: ink.id })}
                    >
                      <span className="ink-dot" data-ink-swatch={ink.id} aria-hidden="true" />
                      {ink.name}
                    </button>
                  ))}
                </div>
              </section>

              <section className="appearance-option" aria-labelledby="appearance-title-font-h">
                <h3 id="appearance-title-font-h">Title font</h3>
                <div className="appearance-choices">
                  {TITLE_FONTS.map((font) => (
                    <button
                      key={font.id}
                      type="button"
                      className="btn appearance-choice"
                      aria-pressed={current.title_font === font.id}
                      disabled={disabled}
                      onClick={() => choose({ title_font: font.id })}
                    >
                      {font.name}
                    </button>
                  ))}
                </div>
              </section>

              <section className="appearance-option" aria-labelledby="appearance-text-font-h">
                <h3 id="appearance-text-font-h">Text font</h3>
                <div className="appearance-choices">
                  {TEXT_FONTS.map((font) => (
                    <button
                      key={font.id}
                      type="button"
                      className="btn appearance-choice"
                      aria-pressed={current.text_font === font.id}
                      disabled={disabled}
                      onClick={() => choose({ text_font: font.id })}
                    >
                      {font.name}
                    </button>
                  ))}
                </div>
              </section>

              <section className="appearance-option" aria-labelledby="appearance-size-h">
                <h3 id="appearance-size-h">Text size</h3>
                <div className="appearance-choices">
                  {SIZES.map((size) => (
                    <button
                      key={size.id}
                      type="button"
                      className="btn appearance-choice"
                      aria-pressed={current.text_size === size.id}
                      disabled={disabled}
                      onClick={() => choose({ text_size: size.id })}
                    >
                      {size.name}
                    </button>
                  ))}
                </div>
              </section>

              <section className="appearance-option" aria-labelledby="appearance-spacing-h">
                <h3 id="appearance-spacing-h">Spacing</h3>
                <div className="appearance-choices">
                  {SPACES.map((space) => (
                    <button
                      key={space.id}
                      type="button"
                      className="btn appearance-choice"
                      aria-pressed={current.spacing === space.id}
                      disabled={disabled}
                      onClick={() => choose({ spacing: space.id })}
                    >
                      {space.name}
                    </button>
                  ))}
                </div>
              </section>

              <section className="appearance-option" aria-labelledby="appearance-grid-h">
                <h3 id="appearance-grid-h">Grid paper</h3>
                <div className="appearance-choices">
                  {GRIDS.map((grid) => (
                    <button
                      key={grid.id}
                      type="button"
                      className="btn appearance-choice"
                      aria-pressed={current.grid_paper === grid.id}
                      disabled={disabled}
                      onClick={() => choose({ grid_paper: grid.id })}
                    >
                      {grid.name}
                    </button>
                  ))}
                </div>
              </section>
            </div>

            <div className="appearance-reset">
              <button
                type="button"
                className="btn sm"
                disabled={disabled}
                onClick={() => choose(DEFAULT_LOOK)}
              >
                Back to the original look
              </button>
            </div>
          </div>

          <section className="appearance-preview-pane" aria-labelledby="appearance-preview-h">
            <h3 id="appearance-preview-h">Preview</h3>
            <div className="appearance-preview-paper" data-grid={current.grid_paper}>
              <div
                className="appearance-preview-body"
                style={{ padding: pad, gap, fontSize: SIZE_PX[current.text_size] }}
              >
                <span className="appearance-preview-title">Quản lý ghi chú</span>
                <div className="appearance-preview-bubble">Hôm nay cần ôn gì?</div>
                <div className="appearance-preview-answer">
                  Bạn có 3 ghi chú đến hạn ôn. Bắt đầu với{" "}
                  <span className="appearance-preview-em">SQLite WAL</span> nhé.
                </div>
                <div className="appearance-preview-actions">
                  <span className="appearance-preview-btn primary">Ôn ngay</span>
                  <span className="appearance-preview-btn">Để sau</span>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </SettingsLayout>
  );
}
