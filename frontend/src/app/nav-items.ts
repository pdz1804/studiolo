/** Sidebar destinations. `ready` ones have a real screen; the rest say so honestly. */
export const NAV_ITEMS = [
  {
    to: "/today",
    label: "Today",
    blurb: "What is due and waiting.",
    group: "main",
    ready: true,
  },
  {
    to: "/inbox",
    label: "Inbox",
    blurb: "Drafts to check and failed captures.",
    group: "main",
    ready: true,
  },
  {
    to: "/recall",
    label: "Recall",
    blurb: "Notes due to review.",
    group: "main",
    ready: true,
  },
  { to: "/library", label: "Library", blurb: "What you learned.", group: "main", ready: true },
  {
    to: "/board",
    label: "Board",
    blurb: "What you must do.",
    group: "main",
    ready: true,
  },
  {
    to: "/chat",
    label: "Chat",
    blurb: "Talk to your agents.",
    group: "main",
    ready: true,
  },
  {
    to: "/agents",
    label: "Agents & skills",
    blurb: "System and yours.",
    group: "main",
    ready: true,
  },
  {
    to: "/automations",
    label: "Automations",
    blurb: "Runs while Studiolo is open.",
    group: "main",
    ready: true,
  },
  {
    to: "/trash",
    label: "Trash",
    blurb: "Deleted items you can restore.",
    group: "foot",
    ready: true,
  },
  { to: "/settings", label: "Settings", blurb: "This installation.", group: "foot", ready: true },
] as const;

export type NavItem = (typeof NAV_ITEMS)[number];

/** The guides. Opened in the default browser; the desktop shell hands new-window links to it. */
export const HELP_URL = "https://pdz1804.github.io/studiolo/";
