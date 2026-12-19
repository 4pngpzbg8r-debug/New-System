import { lazy } from "react";

// Dashboard is the landing page, so it stays in the main bundle.
export { DashboardView } from "./DashboardView.js";
export { MessengerWidget } from "./MessengerWidget.js";

// Every other view is split into its own chunk and loaded on demand.
const loaders = {
  AuditView: () => import("./AuditView.js").then((m) => ({ default: m.AuditView })),
  KidsView: () => import("./KidsView.js").then((m) => ({ default: m.KidsView })),
  CafeView: () => import("./CafeView.js").then((m) => ({ default: m.CafeView })),
  MenuView: () => import("./MenuView.js").then((m) => ({ default: m.MenuView })),
  PricingView: () => import("./PricingView.js").then((m) => ({ default: m.PricingView })),
  MembershipsView: () =>
    import("./MembershipsView.js").then((m) => ({ default: m.MembershipsView })),
  ShiftsView: () => import("./OperationalViews.js").then((m) => ({ default: m.ShiftsView })),
  ReportsView: () => import("./OperationalViews.js").then((m) => ({ default: m.ReportsView })),
  TeamView: () => import("./OperationalViews.js").then((m) => ({ default: m.TeamView })),
  MessagesView: () => import("./OperationalViews.js").then((m) => ({ default: m.MessagesView })),
  SettingsView: () => import("./OperationalViews.js").then((m) => ({ default: m.SettingsView })),
  InventoryView: () => import("./InventoryView.js").then((m) => ({ default: m.InventoryView })),
};

export const AuditView = lazy(loaders.AuditView);
export const KidsView = lazy(loaders.KidsView);
export const CafeView = lazy(loaders.CafeView);
export const MenuView = lazy(loaders.MenuView);
export const PricingView = lazy(loaders.PricingView);
export const MembershipsView = lazy(loaders.MembershipsView);
export const ShiftsView = lazy(loaders.ShiftsView);
export const ReportsView = lazy(loaders.ReportsView);
export const TeamView = lazy(loaders.TeamView);
export const MessagesView = lazy(loaders.MessagesView);
export const SettingsView = lazy(loaders.SettingsView);
export const InventoryView = lazy(loaders.InventoryView);

/** Warm the view chunks while the browser is idle so navigation feels instant. */
export function prefetchViews(): void {
  if (typeof window === "undefined") return;
  const run = () => {
    for (const load of Object.values(loaders)) void load().catch(() => {});
  };
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => number })
    .requestIdleCallback;
  if (idle) idle(run);
  else window.setTimeout(run, 3000);
}
