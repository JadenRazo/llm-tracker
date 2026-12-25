"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

/** A command as text that wraps, with a button that copies it. Without JavaScript the text can still be selected. */
export function CopyText({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("copied"); } catch { setState("failed"); }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 3000);
  };
  return (
    <div className="copy-text">
      <code>{text}</code>
      <button type="button" onClick={copy} aria-label={`Copy ${label}`}>{state === "copied" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}</button>
      <span role="status" className={state === "failed" ? "copy-failed" : "sr-only"}>{state === "copied" ? "Copied" : state === "failed" ? "Couldn’t copy. Select the text instead." : ""}</span>
    </div>
  );
}
