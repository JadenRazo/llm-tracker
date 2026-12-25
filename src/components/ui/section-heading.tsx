import type { ReactNode } from "react";

/** The title of a part of a page, with an optional link or note on the right. */
export function SectionHeading({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="section-head">
      <h2>{title}</h2>
      {action ? <div className="min-w-0">{action}</div> : null}
    </div>
  );
}
