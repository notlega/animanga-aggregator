import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * app-wide toast viewport, mounted once at the root
 *
 * @param props - forwarded sonner options
 * @returns the toaster
 */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="dark"
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast: "bg-surface! border-border! text-text!",
          description: "text-muted!",
          success: "text-success!",
          error: "text-danger!",
        },
      }}
      {...props}
    />
  );
}
