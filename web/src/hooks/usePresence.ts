import { useLayoutEffect, useState } from "react";

// Delay unmount for exit motion. Reopening cancels cleanup, including for native dialogs.
export function usePresence<T>(value: T | undefined) {
  const [previous, setPrevious] = useState(value);
  useLayoutEffect(() => {
    if (value !== undefined) {
      setPrevious(value);
      return;
    }
    if (previous === undefined) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 120 : 200;
    const timer = window.setTimeout(() => setPrevious(undefined), delay);
    return () => window.clearTimeout(timer);
  }, [value, previous]);
  return { shown: value ?? previous, leaving: value === undefined && previous !== undefined };
}
