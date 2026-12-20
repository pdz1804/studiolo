import { Link } from "@tanstack/react-router";
import { type FocusEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatUsage } from "../../api/actions";
import { useThreadUsage } from "./queries";
import { finite, formatCount, formatUsd, modelLabel } from "./usage-format";

/** A usage payload the card can show; anything malformed reads as unavailable. */
function usable(data: ChatUsage | undefined): ChatUsage | null {
  if (!data) return null;
  if (finite(data.context_tokens) === null || finite(data.compact_at) === null) return null;
  return data;
}

/**
 * The small ring beside Send. It holds no text: hover, focus or tap opens the card with the
 * context size, this chat's cost estimate, the model and the earlier summary.
 */
export function ContextRing({ threadId }: { threadId: string }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const summaryDialog = useRef<HTMLDialogElement>(null);
  const cardId = useId();
  const usage = useThreadUsage(threadId);
  const data = usable(usage.data);
  const open = hovered || focused || pinned;

  useEffect(() => {
    if (!pinned) return;
    const onDown = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) {
        setPinned(false);
        setHovered(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [pinned]);

  const summaryText = data && typeof data.summary === "string" ? data.summary : "";
  useEffect(() => {
    const el = summaryDialog.current;
    if (!el) return;
    if (summaryOpen && summaryText) {
      if (!el.open) {
        if (typeof el.showModal === "function") el.showModal();
        else el.setAttribute("open", "");
      }
    } else if (!summaryOpen && el.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
    }
  }, [summaryOpen, summaryText]);

  function closeSummary() {
    setSummaryOpen(false);
    const el = summaryDialog.current;
    if (!el?.open) return;
    if (typeof el.close === "function") el.close();
    else el.removeAttribute("open");
  }

  function onBlur(event: FocusEvent<HTMLSpanElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
  }

  const tokens = finite(data?.context_tokens) ?? 0;
  const compact = finite(data?.compact_at) ?? 0;
  const window = finite(data?.context_window) ?? compact;
  const fill = compact > 0 ? Math.max(0, Math.min(100, Math.round((tokens / compact) * 100))) : 0;
  const costAmount = data ? finite(data.cost_usd) : null;
  const costNote =
    data && typeof data.cost_note === "string" && data.cost_note ? data.cost_note : "price unknown";
  const unpriced = finite(data?.unpriced_runs) ?? 0;
  const summaryMessages = finite(data?.summary_messages) ?? 0;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover, focus and Escape drive the card
    <span
      className="context-ring-wrap"
      ref={wrap}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        setPinned(false);
        setHovered(false);
        const active = document.activeElement;
        if (active instanceof HTMLElement && wrap.current?.contains(active)) active.blur();
      }}
    >
      <button
        type="button"
        className="context-ring"
        aria-label="Context usage"
        aria-expanded={open}
        aria-controls={cardId}
        data-fill={fill}
        onClick={() => setPinned((was) => !was)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
          <circle className="ring-track" cx="12" cy="12" r="8" />
          <circle
            className="ring-fill"
            cx="12"
            cy="12"
            r="8"
            pathLength={100}
            strokeDasharray="100"
            strokeDashoffset={100 - fill}
          />
        </svg>
      </button>
      {open && (
        <section className="usage-card context-card" id={cardId} aria-label="Context usage details">
          {!data ? (
            <p className="muted sm">
              {usage.isError ? "Usage is not available." : "Reading usage…"}
            </p>
          ) : (
            <>
              <p className="usage-title">This chat</p>
              <p className="usage-line">
                Context: {formatCount(tokens)} of {formatCount(window)} tokens
              </p>
              <p className="usage-sub muted">Compacts at {formatCount(compact)} tokens</p>
              <p className="usage-line">
                Cost:{" "}
                {costAmount !== null ? (
                  <>
                    <b>{formatUsd(costAmount)}</b> <span className="usage-estimate">estimate</span>
                  </>
                ) : (
                  <>
                    <span className="usage-note">{costNote}</span>
                    {costNote === "price unknown" && (
                      <>
                        {" "}
                        <Link to="/settings" className="lnk usage-link">
                          Set a price
                        </Link>
                      </>
                    )}
                  </>
                )}
              </p>
              {unpriced > 0 && (
                <p className="usage-sub muted">
                  Leaves out {formatCount(unpriced)} {unpriced === 1 ? "run" : "runs"}
                </p>
              )}
              <p className="usage-line">Model: {modelLabel(data.provider, data.model)}</p>
              {summaryText && (
                <button
                  type="button"
                  className="btn sm usage-summary-btn"
                  onClick={() => {
                    setPinned(false);
                    setHovered(false);
                    setFocused(false);
                    setSummaryOpen(true);
                  }}
                >
                  View summary
                </button>
              )}
            </>
          )}
        </section>
      )}
      {createPortal(
        // biome-ignore lint/a11y/useKeyWithClickEvents: Esc closes the dialog; a backdrop click only does the same
        <dialog
          ref={summaryDialog}
          className="summary-dialog"
          aria-label="Summary of earlier messages"
          onClose={() => setSummaryOpen(false)}
          onClick={(event) => {
            if (event.target === summaryDialog.current) closeSummary();
          }}
        >
          <div className="summary-head">
            <h2>What this chat remembered</h2>
            <button type="button" className="btn sm" onClick={closeSummary}>
              Close
            </button>
          </div>
          <p className="muted sm">
            {summaryMessages > 0
              ? `Covers the first ${formatCount(summaryMessages)} messages of this chat.`
              : "The older part of this chat, kept in short."}
          </p>
          <div className="summary-text">{summaryText}</div>
        </dialog>,
        document.body,
      )}
    </span>
  );
}
