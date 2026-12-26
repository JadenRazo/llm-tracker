import type { ReactNode } from "react";
import type { FieldView } from "@/lib/lineup/view";

/**
 * One field's text. A kept value carries its own date and says the latest
 * check could not confirm it; a recorded price says when it applied; a verified
 * value has its date as a tooltip on the element that carries data-field-state.
 */
export function FieldText({ field, text = field.text, children }: { field: FieldView; text?: string; children?: ReactNode }) {
  return <>{children ?? text}{field.state === "kept" && <span className="field-caveat">{`Last ${field.dated}. ${field.note}`}</span>}{field.state === "recorded" && field.dated && <span className="field-caveat">{field.dated}</span>}</>;
}

/** Attributes for the element that holds one field. */
export const fieldProps = (field: FieldView) => ({ "data-field-state": field.state, title: field.state === "verified" && field.dated ? field.dated : undefined });
