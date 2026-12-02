import { createRootRoute, createRoute, createRouter, redirect } from "@tanstack/react-router";
import { AgentsPage, validateAgentsSearch } from "../features/agents/agents-page";
import { ChatPage, validateChatSearch } from "../features/chat/chat-page";
import { LibraryPage } from "../features/library/library-page";
import { validateLibrarySearch } from "../features/library/library-search";
import { SettingsPage } from "../features/settings/settings-page";
import { TrashPage } from "../features/trash/trash-page";
import { NAV_ITEMS, type NavItem } from "./nav-items";
import { Shell } from "./shell";

/** Honest empty state for screens that arrive in a later phase. No fake data. */
function LaterPhase({ item }: { item: NavItem }) {
  return (
    <section className="plain-v" aria-label={item.label}>
      <div className="view-h">
        <h1 className="view-title">{item.label}</h1>
        <span className="muted">{item.blurb}</span>
      </div>
      <div className="empty">
        <b>{item.label} arrives in a later phase.</b>
        <p>Nothing is stored here yet. The Library, Trash and capture already work.</p>
      </div>
    </section>
  );
}

const rootRoute = createRootRoute({ component: Shell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/library" });
  },
});

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/library",
  validateSearch: validateLibrarySearch,
  component: LibraryPage,
});
const trashRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/trash",
  component: TrashPage,
});
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/chat",
  validateSearch: validateChatSearch,
  component: ChatPage,
});
const agentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/agents",
  validateSearch: validateAgentsSearch,
  component: AgentsPage,
});

const laterRoutes = NAV_ITEMS.filter((item) => !item.ready).map((item) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: item.to,
    component: () => <LaterPhase item={item} />,
  }),
);

const routeTree = rootRoute.addChildren([
  indexRoute,
  libraryRoute,
  trashRoute,
  settingsRoute,
  chatRoute,
  agentsRoute,
  ...laterRoutes,
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
