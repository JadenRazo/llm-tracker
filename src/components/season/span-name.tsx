"use client";

import type { ReactNode } from "react";
import { useLinkStatus } from "next/link";

/** The words of a span link. They breathe while the other drawing is on its way. */
export function SpanName({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return <span data-pending={pending || undefined}>{children}</span>;
}
