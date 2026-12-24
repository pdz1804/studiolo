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
import { InboxPage, validateInboxSearch } from "../features/inbox/inbox-page";
import { LibraryPage } from "../features/library/library-page";
import { validateLibrarySearch } from "../features/library/library-search";
import { RecallPage } from "../features/recall/recall-page";
import { AboutPage } from "../features/settings/about-page";
import { AgentsPage as SettingsAgentsPage } from "../features/settings/agents-page";
import { AppearancePage } from "../features/settings/appearance-page";
import { BrowserPage } from "../features/settings/browser-page";
import { ConnectPage } from "../features/settings/connect-page";
import { MemoryPage } from "../features/settings/memory-page";
import { SettingsPage } from "../features/settings/settings-page";
import { StoragePage } from "../features/settings/storage-page";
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
const inboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inbox",
  validateSearch: validateInboxSearch,
  component: InboxPage,
});
const recallRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/recall",
  component: RecallPage,
});
const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/library",
  validateSearch: validateLibrarySearch,
  beforeLoad: ({ search }) => {
    if (search.c === "review") {
      throw redirect({ to: "/inbox", search: search.note ? { note: search.note } : {} });
    }
  },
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
const settingsToolsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/tools",
  component: SettingsAgentsPage,
});
const settingsAgentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/agents",
  beforeLoad: () => {
    throw redirect({ to: "/settings/tools" });
  },
});
const settingsCodingAgentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/coding-agents",
  component: ConnectPage,
});
const settingsConnectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/connect",
  beforeLoad: () => {
    throw redirect({ to: "/settings/coding-agents" });
  },
});
const settingsBrowserRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/browser",
  component: BrowserPage,
});
const settingsUsageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/usage",
  component: UsagePage,
});
const settingsStorageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/storage",
  component: StoragePage,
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
  inboxRoute,
  recallRoute,
  libraryRoute,
  boardRoute,
  trashRoute,
  captureRoute,
  settingsRoute,
  appearanceRoute,
  memoryRoute,
  settingsToolsRoute,
  settingsAgentsRoute,
  settingsCodingAgentsRoute,
  settingsConnectRoute,
  settingsBrowserRoute,
  settingsUsageRoute,
  settingsStorageRoute,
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
