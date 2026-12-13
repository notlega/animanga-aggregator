import { useEffect, useState } from "react";

/**
 * debounces a value by a fixed delay
 *
 * @param value - the raw value
 * @param delay - milliseconds to wait
 * @returns the settled value
 */
export function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);

    return () => clearTimeout(timer);
  }, [value, delay]);

  return settled;
}
