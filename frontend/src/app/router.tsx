import { createRootRoute, createRoute, createRouter, redirect } from "@tanstack/react-router";
import { AgentsPage, validateAgentsSearch } from "../features/agents/agents-page";
import {
  AutomationsPage,
  validateAutomationsSearch,
} from "../features/automations/automations-page";
import { BoardPage } from "../features/board/board-page";
import { validateBoardSearch } from "../features/board/board-search";
import { validateCaptureSearch } from "../features/capture/capture-link";
import { CaptureLinkPage } from "../features/capture/capture-link-page";
import { ChatPage, validateChatSearch } from "../features/chat/chat-page";
import { LibraryPage } from "../features/library/library-page";
import { validateLibrarySearch } from "../features/library/library-search";
import { AboutPage } from "../features/settings/about-page";
import { AgentsPage as SettingsAgentsPage } from "../features/settings/agents-page";
import { AppearancePage } from "../features/settings/appearance-page";
import { ConnectPage } from "../features/settings/connect-page";
import { MemoryPage } from "../features/settings/memory-page";
import { SettingsPage } from "../features/settings/settings-page";
import { UsagePage } from "../features/settings/usage-page";
import { TodayPage } from "../features/today/today-page";
import { TrashPage } from "../features/trash/trash-page";
import { Shell } from "./shell";

const rootRoute = createRootRoute({ component: Shell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/library" });
  },
});

const todayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/today",
  component: TodayPage,
});
const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/library",
  validateSearch: validateLibrarySearch,
  component: LibraryPage,
});
const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/board",
  validateSearch: validateBoardSearch,
  component: BoardPage,
});
const trashRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/trash",
  component: TrashPage,
});
const captureRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/capture",
  validateSearch: validateCaptureSearch,
  component: CaptureLinkPage,
});
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const appearanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/appearance",
  component: AppearancePage,
});
const memoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/memory",
  component: MemoryPage,
});
const settingsAgentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/agents",
  component: SettingsAgentsPage,
});
const settingsConnectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/connect",
  component: ConnectPage,
});
const settingsUsageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/usage",
  component: UsagePage,
});
const settingsAboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/about",
  component: AboutPage,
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

const automationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/automations",
  validateSearch: validateAutomationsSearch,
  component: AutomationsPage,
});

export const routeTree = rootRoute.addChildren([
  indexRoute,
  todayRoute,
  libraryRoute,
  boardRoute,
  trashRoute,
  captureRoute,
  settingsRoute,
  appearanceRoute,
  memoryRoute,
  settingsAgentsRoute,
  settingsConnectRoute,
  settingsUsageRoute,
  settingsAboutRoute,
  chatRoute,
  agentsRoute,
  automationsRoute,
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
