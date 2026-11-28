import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const [shellSource, appBarSource, dockSource] = await Promise.all([
  readFile(new URL("./admin-shell-chrome.tsx", import.meta.url), "utf8"),
  readFile(new URL("./admin-app-bar.tsx", import.meta.url), "utf8"),
  readFile(new URL("./mobile-bottom-nav.tsx", import.meta.url), "utf8"),
]);

describe("Spatial Atelier admin shell chrome", () => {
  it("tracks pending admin navigation and clears it after route changes", () => {
    assert.match(shellSource, /const \[pendingHref, setPendingHref\]/);
    assert.match(shellSource, /setPendingHref\(null\)/);
    assert.match(shellSource, /\[pathname, searchParams\]/);
  });

  it("shows immediate loading feedback for admin navigation links", () => {
    assert.match(shellSource, /aria-label="Loading admin page"/);
    assert.match(shellSource, /pendingHref === item\.href/);
    assert.match(shellSource, /Opening/);
  });

  it("persists Porcelain Light and Velvet Espresso Dark theme with View Transitions", () => {
    assert.match(shellSource, /"sf-studio-theme"/);
    assert.match(shellSource, /data-studio-theme/);
    assert.match(shellSource, /startViewTransition/);
  });

  it("renders machined squircle brand mark, theme-aware wordmarks, focusable heading, and + New Order island pill", () => {
    assert.match(appBarSource, /\/brand\/mark-gold\.png/);
    assert.match(appBarSource, /\/brand\/logo-dark\.png/);
    assert.match(appBarSource, /\/brand\/logo-light\.png/);
    assert.match(appBarSource, /id="admin-view-heading"/);
    assert.match(appBarSource, /tabIndex=\{-1\}/);
    assert.match(appBarSource, /\/admin\/orders\/new/);
    assert.match(appBarSource, /btn-island/);
    assert.match(appBarSource, /btn-island-circle/);
  });

  it("renders the 4-tab Floating Capsule Island Dock with View Transitions and zero Simple Mode labels", () => {
    assert.match(dockSource, /floating-dock-wrap/);
    assert.match(dockSource, /floating-dock/);
    assert.match(dockSource, /dock-item/);
    assert.match(dockSource, /aria-current=\{item\.isActive \? "page" : undefined\}/);
    assert.match(dockSource, /startViewTransition/);
    assert.match(shellSource, /strokeWidth=\{1\.75\}/);

    assert.doesNotMatch(shellSource, /Simple Mode/i);
    assert.doesNotMatch(appBarSource, /Simple Mode/i);
    assert.doesNotMatch(dockSource, /Simple Mode/i);
  });
});
