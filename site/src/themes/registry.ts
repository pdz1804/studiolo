import type { ImageMetadata } from "astro";
import inboxShot from "../assets/shots/inbox-oli.png";
import todayShot from "../assets/shots/today-oli.png";

/** The pieces a look can put under its headline, in order. */
export type HeroBlock = "shot" | "session" | "steps";

export interface Theme {
  /** Matches the stylesheet name in this folder and the value kept in localStorage. */
  id: string;
  /** The name shown on the switch. */
  label: string;
  headline: string;
  /** A word of the headline that gets the pen underline. */
  marked?: string;
  lead: string;
  blocks: readonly HeroBlock[];
  shot: { image: ImageMetadata; alt: string };
}

/** Adding a look takes one entry here and one `<id>.css` beside it. The first entry is the default. */
export const themes: readonly [Theme, ...Theme[]] = [
  {
    id: "ruled",
    label: "Ruled page",
    headline: "Keep what you learn. Check that you still know it.",
    marked: "Check",
    lead: "A private study desk for Windows. Save pages and lessons, approve them as notes, and answer your own questions when they come due.",
    blocks: ["shot", "steps"],
    shot: { image: todayShot, alt: "Studiolo's Today screen with the next task and weekly goals" },
  },
  {
    id: "blackboard",
    label: "Blackboard",
    headline: "Your coding agent takes notes. You decide what stays.",
    lead: "Studiolo connects to Claude Code and other MCP tools. Lessons from a session wait in your Inbox, then come back as questions.",
    blocks: ["session", "shot"],
    shot: {
      image: inboxShot,
      alt: "The Inbox showing a lesson from an outside agent, with Reject, Edit and Accept buttons",
    },
  },
];
