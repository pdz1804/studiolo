/** Sidebar destinations. Each is a placeholder until its feature phase lands. */
export const NAV_ITEMS = [
  { to: "/library", label: "Library", blurb: "What you learned." },
  { to: "/board", label: "Board", blurb: "What you must do." },
  { to: "/chat", label: "Chat", blurb: "Talk to your agents." },
  { to: "/agents", label: "Agents & skills", blurb: "System and yours." },
  { to: "/trash", label: "Trash", blurb: "Deleted items you can restore." },
  { to: "/settings", label: "Settings", blurb: "Models, keys and vault." },
] as const;

export type NavItem = (typeof NAV_ITEMS)[number];
