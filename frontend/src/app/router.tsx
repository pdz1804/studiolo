import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { HealthStatus } from "../features/health/health-status";
import { NAV_ITEMS, type NavItem } from "./nav-items";

function Shell() {
  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          <span className="brand-name">Studiolo</span>
        </div>
        <nav className="nav" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <Link key={item.to} to={item.to}>
              {item.label}
            </Link>
          ))}
        </nav>
        <p className="side-foot">Local only</p>
      </aside>
      <main className="view">
        <Outlet />
      </main>
    </div>
  );
}

function Placeholder({ item }: { item: NavItem }) {
  return (
    <section className="page">
      <h1 className="view-title">{item.label}</h1>
      <p className="muted">{item.blurb} Coming in a later phase.</p>
      <HealthStatus />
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

const navRoutes = NAV_ITEMS.map((item) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: item.to,
    component: () => <Placeholder item={item} />,
  }),
);

const routeTree = rootRoute.addChildren([indexRoute, ...navRoutes]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
