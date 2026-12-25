import type { ReactNode } from "react";

/** The title of a page, one sentence about it and, where useful, links to its sources. */
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {description ? <p>{description}</p> : null}
      {actions ? <div className="page-head-actions">{actions}</div> : null}
    </header>
  );
}
