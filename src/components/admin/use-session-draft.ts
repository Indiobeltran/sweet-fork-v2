"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Text state that survives a refresh or an iOS tab reload (sessionStorage, this tab only).
 * Call clear() after a successful submit. Pass null as key to turn it off.
 */
export function useSessionDraft(key: string | null, initial = "") {
  const storageKey = key ? `sf-draft:${key}` : null;
  const [value, setValue] = useState(initial);

  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      if (saved !== null) setValue(saved);
    } catch {
      // Storage can be blocked in private browsing; the draft just isn't kept.
    }
  }, [storageKey]);

  const update = useCallback(
    (next: string) => {
      setValue(next);
      if (!storageKey) return;
      try {
        if (next) window.sessionStorage.setItem(storageKey, next);
        else window.sessionStorage.removeItem(storageKey);
      } catch {
        // Ignore storage errors.
      }
    },
    [storageKey],
  );

  const clear = useCallback(() => update(""), [update]);

  return [value, update, clear] as const;
}
