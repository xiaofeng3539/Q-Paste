import { useEffect, useRef } from "react";

export const FLORAL_BACK_PRIORITY = {
  IMAGE_PREVIEW: 100,
  DELETE_MODAL: 90,
  CONTEXT_MENU: 85,
  POPOVER: 80,
  SHORTCUT_RECORDING: 75,
  SIDE_PANEL: 70,
  INLINE_EDIT: 60,
  SUBVIEW: 50,
  SELECTION: 40,
  SEARCH: 30,
} as const;

export type FloralBackTriggerSource = "dom" | "ipc";
export type FloralBackHandler = () => boolean | void;

interface RegisteredFloralHandler {
  id: number;
  priority: number;
  handler: FloralBackHandler;
}

export function createFloralBackNavigationManager(
  options: { dedupeWindowMs?: number; now?: () => number } = {},
) {
  const dedupeWindowMs = options.dedupeWindowMs ?? 200;
  const now = options.now ?? (() => Date.now());
  let nextId = 1;
  let entries: RegisteredFloralHandler[] = [];
  let lastSource: FloralBackTriggerSource | null = null;
  let lastAt = -Infinity;

  const register = (priority: number, handler: FloralBackHandler): (() => void) => {
    const id = nextId++;
    entries.push({ id, priority, handler });
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      entries = entries.filter((entry) => entry.id !== id);
    };
  };

  const dispatch = (source: FloralBackTriggerSource): boolean => {
    const currentNow = now();
    if (lastSource !== null && source !== lastSource && currentNow - lastAt < dedupeWindowMs) {
      return false;
    }
    lastSource = source;
    lastAt = currentNow;

    const ordered = [...entries].sort((a, b) => b.priority - a.priority || b.id - a.id);
    for (const entry of ordered) {
      if (entry.handler() !== false) return true;
    }
    return false;
  };

  const reset = () => {
    nextId = 1;
    entries = [];
    lastSource = null;
    lastAt = -Infinity;
  };

  return { register, dispatch, reset };
}

export const floralBackNavigation = createFloralBackNavigationManager();

let floralListenersInstalled = false;

export function installFloralBackListeners(): void {
  if (typeof window === "undefined" || floralListenersInstalled) return;
  floralListenersInstalled = true;

  const onMouseDown = (event: MouseEvent) => {
    if (event.button === 3 || event.button === 4) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onMouseUp = (event: MouseEvent) => {
    if (event.button === 3) {
      event.preventDefault();
      event.stopPropagation();
      floralBackNavigation.dispatch("dom");
    } else if (event.button === 4) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onAuxClick = (event: MouseEvent) => {
    if (event.button === 3 || event.button === 4) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  window.addEventListener("mousedown", onMouseDown, true);
  window.addEventListener("mouseup", onMouseUp, true);
  window.addEventListener("auxclick", onAuxClick, true);
  void window.electronAPI?.floralListen?.("back", () => {
    floralBackNavigation.dispatch("ipc");
  });
}

export function useFloralBackHandler(
  enabled: boolean,
  handler: FloralBackHandler,
  priority: number,
): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    installFloralBackListeners();
    return floralBackNavigation.register(priority, () => handlerRef.current());
  }, [enabled, priority]);
}
