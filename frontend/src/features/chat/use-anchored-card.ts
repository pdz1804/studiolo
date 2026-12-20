import { type CSSProperties, type RefObject, useLayoutEffect, useState } from "react";

const GAP = 8;
const SIDE = 16;
const EDGE = 8;

export type CardPlacement = "above" | "below";

type Bounds = { top: number; left: number; right: number; bottom: number };
type Place = { left: number; top: number; placement: CardPlacement };

function boundsFor(anchor: HTMLElement): Bounds {
  const bounds: Bounds = {
    top: EDGE,
    left: SIDE,
    right: window.innerWidth - SIDE,
    bottom: window.innerHeight - EDGE,
  };
  let parent = anchor.parentElement;
  while (parent && parent !== document.body) {
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === "auto" || overflow === "scroll") {
      const rect = parent.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        bounds.top = Math.max(bounds.top, rect.top + EDGE);
        bounds.left = Math.max(bounds.left, rect.left + EDGE);
        bounds.right = Math.min(bounds.right, rect.right - EDGE);
        bounds.bottom = Math.min(bounds.bottom, rect.bottom - EDGE);
      }
      break;
    }
    parent = parent.parentElement;
  }
  return bounds;
}

/**
 * Keep a portalled card beside its anchor: fixed to the viewport, inside the scrollport that holds
 * the anchor, flipped below when there is no room above and clamped on both axes.
 */
export function useAnchoredCard(
  anchor: RefObject<HTMLElement | null>,
  card: RefObject<HTMLElement | null>,
  open: boolean,
  align: "start" | "end",
): { style: CSSProperties; placement: CardPlacement } {
  const [place, setPlace] = useState<Place | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const update = () => {
      const anchorEl = anchor.current;
      const cardEl = card.current;
      if (!anchorEl || !cardEl) return;
      const anchorRect = anchorEl.getBoundingClientRect();
      const cardRect = cardEl.getBoundingClientRect();
      const width = cardRect.width || cardEl.offsetWidth;
      const height = cardRect.height || cardEl.offsetHeight;
      const bounds = boundsFor(anchorEl);

      let placement: CardPlacement = "above";
      let top = anchorRect.top - GAP - height;
      if (top < bounds.top && anchorRect.bottom + GAP + height <= bounds.bottom) {
        placement = "below";
        top = anchorRect.bottom + GAP;
      }
      const maxTop = Math.max(bounds.top, bounds.bottom - height);
      top = Math.min(Math.max(top, bounds.top), maxTop);

      let left = align === "end" ? anchorRect.right - width : anchorRect.left;
      const maxLeft = Math.max(bounds.left, bounds.right - width);
      left = Math.min(Math.max(left, bounds.left), maxLeft);

      setPlace({ left, top, placement });
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (observer) {
      if (anchor.current) observer.observe(anchor.current);
      if (card.current) observer.observe(card.current);
    }
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, card, open, align]);

  return {
    placement: place?.placement ?? "above",
    style: {
      position: "fixed",
      left: place?.left ?? 0,
      top: place?.top ?? 0,
    },
  };
}
