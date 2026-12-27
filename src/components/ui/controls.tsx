"use client";

import { useEffect, useImperativeHandle, useRef, type ChangeEvent, type ComponentProps, type CSSProperties, type Ref } from "react";
import { ChevronDown } from "lucide-react";
import { clsx } from "clsx";

type Field = HTMLInputElement | HTMLSelectElement;

/**
 * A control can be moved before the scripts arrive. The page then knows nothing of it: the slider stands at one place and
 * the numbers beside it belong to another. So the first thing a control does is to pass on what it already shows.
 */
export function useEarlyChoice<E extends Field>(given: Ref<E> | undefined, value: unknown, onChange: ((event: ChangeEvent<E>) => void) | undefined, read: (field: E) => unknown = (field) => field.value) {
  const own = useRef<E>(null), first = useRef({ value, onChange, read });
  useImperativeHandle(given, () => own.current!, []);
  useEffect(() => {
    const field = own.current, { value: known, onChange: tell, read: shown } = first.current;
    if (field && known !== undefined && String(shown(field)) !== String(known)) tell?.({ target: field, currentTarget: field } as ChangeEvent<E>);
  }, []);
  return own;
}

/** A search field or a tick box that keeps what was typed or ticked early. */
export function Input({ ref, ...props }: ComponentProps<"input">) {
  const ticks = props.type === "checkbox";
  const own = useEarlyChoice(ref, ticks ? props.checked : props.value, props.onChange, (field) => (ticks ? field.checked : field.value));
  return <input ref={own} autoComplete="off" {...props} />;
}

/** A menu of choices. The frame sits around it: Chrome prepares a rounded menu slowly on a first visit. */
export function Select({ className, ref, ...props }: ComponentProps<"select">) {
  const own = useEarlyChoice(ref, props.value, props.onChange);
  // Without autocomplete="off" some browsers put the last choice back after a reload, and only in the menu.
  return <span className={clsx("filter-select", className)}><select ref={own} autoComplete="off" {...props} /><ChevronDown size={16} aria-hidden /></span>;
}

/** A thin line with a seed on it, filled up to `share` (0 to 1). Two flat lines, no gradient, for the same reason. */
export function Slider({ share, className, ref, ...props }: ComponentProps<"input"> & { share: number }) {
  const own = useEarlyChoice(ref, props.value, props.onChange), before = useRef("");
  // A finger that scrolls the page over a slider sets it for a moment. The browser then takes the gesture for the page, and the slider goes back.
  return <span className={clsx("slider", className)} style={{ "--v": share } as CSSProperties}><input ref={own} type="range" autoComplete="off" {...props}
    onPointerDownCapture={(event) => { before.current = event.currentTarget.value; }}
    onPointerCancel={(event) => {
      const field = event.currentTarget;
      if (field.value === before.current) return;
      field.value = before.current;
      props.onChange?.({ target: field, currentTarget: field } as ChangeEvent<HTMLInputElement>);
    }} /></span>;
}
