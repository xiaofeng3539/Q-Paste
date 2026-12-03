import { describe, expect, test, vi } from "vitest";
import {
  FLORAL_BACK_PRIORITY,
  createFloralBackNavigationManager,
} from "./backNavigation";

describe("floral backNavigation manager", () => {
  test("dispatches highest priority handler first and supports LIFO within same priority", () => {
    let now = 1000;
    const manager = createFloralBackNavigationManager({ dedupeWindowMs: 200, now: () => now });
    const order: string[] = [];

    const offPanel = manager.register(FLORAL_BACK_PRIORITY.SIDE_PANEL, () => {
      order.push("side-panel");
    });
    const offFirstMenu = manager.register(FLORAL_BACK_PRIORITY.CONTEXT_MENU, () => {
      order.push("menu-1");
    });
    const offSecondMenu = manager.register(FLORAL_BACK_PRIORITY.CONTEXT_MENU, () => {
      order.push("menu-2");
    });

    expect(manager.dispatch("ipc")).toBe(true);
    expect(order).toEqual(["menu-2"]);

    offSecondMenu();
    now += 250;
    expect(manager.dispatch("dom")).toBe(true);
    expect(order).toEqual(["menu-2", "menu-1"]);

    offFirstMenu();
    now += 250;
    expect(manager.dispatch("dom")).toBe(true);
    expect(order).toEqual(["menu-2", "menu-1", "side-panel"]);

    offPanel();
    now += 250;
    expect(manager.dispatch("ipc")).toBe(false);
  });

  test("falls through when a handler returns false and deduplicates cross-source bursts", () => {
    let now = 2000;
    const manager = createFloralBackNavigationManager({ dedupeWindowMs: 200, now: () => now });
    const fallback = vi.fn();

    manager.register(FLORAL_BACK_PRIORITY.SEARCH, fallback);
    manager.register(FLORAL_BACK_PRIORITY.SELECTION, () => false);

    expect(manager.dispatch("dom")).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(1);

    now += 30;
    expect(manager.dispatch("ipc")).toBe(false);
    expect(fallback).toHaveBeenCalledTimes(1);

    now += 30;
    expect(manager.dispatch("dom")).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(2);

    now += 220;
    expect(manager.dispatch("ipc")).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(3);
  });
});
