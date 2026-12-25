import type { ComponentProps, CSSProperties } from "react";
import { ChevronDown } from "lucide-react";
import { clsx } from "clsx";

/** A menu of choices. The frame sits around it: Chrome prepares a rounded menu slowly on a first visit. */
export function Select({ className, ...props }: ComponentProps<"select">) {
  return <span className={clsx("filter-select", className)}><select {...props} /><ChevronDown size={16} aria-hidden /></span>;
}

/** A thin line with a seed on it, filled up to `share` (0 to 1). Two flat lines, no gradient, for the same reason. */
export function Slider({ share, className, ...props }: ComponentProps<"input"> & { share: number }) {
  return <span className={clsx("slider", className)} style={{ "--v": share } as CSSProperties}><input type="range" {...props} /></span>;
}
