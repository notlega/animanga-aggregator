import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * merges tailwind classes with variant overrides winning
 *
 * @param inputs - class list, falsy entries dropped
 * @returns merged class string
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
