import { cn } from "@lib/utils";
import * as SwitchPrimitive from "@radix-ui/react-switch";

/**
 * radix switch styled for the dark theme
 *
 * the root renders a native button with role switch and aria-checked
 *
 * @param props - radix switch root props plus an optional class
 * @returns the switch
 */
export function Switch({
  className,
  ...props
}: SwitchPrimitive.SwitchProps & { className?: string }) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-border bg-hover transition-colors data-[state=checked]:bg-accent-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block size-4 rounded-full bg-text transition-transform data-[state=unchecked]:translate-x-0.5 data-[state=checked]:translate-x-4" />
    </SwitchPrimitive.Root>
  );
}
