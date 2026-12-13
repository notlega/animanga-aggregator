import { cn } from "@lib/utils";
import type * as React from "react";
import { forwardRef } from "react";

export const Input = forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-8 w-full rounded-md border border-border bg-surface px-2.5 text-sm text-text placeholder:text-muted focus:border-accent focus:outline-none",
      className,
    )}
    {...props}
  />
));

Input.displayName = "Input";
