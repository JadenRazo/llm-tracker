"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { compareHref } from "@/lib/benchmarks/selection";
import type { TaskGuidance } from "@/lib/lineup/view";

export function TaskGuide({ tasks }: { tasks: TaskGuidance[] }) {
  const [active, setActive] = useState(0);
  const task = tasks[active];
  if (!task) return null;
  return (
    <section className="task-guide" aria-labelledby="task-guide-heading">
      <div className="task-guide-intro"><p className="intro-kicker">A starting point</p><h2 id="task-guide-heading">What are you working on?</h2><p>Choose a task to see what matters.</p></div>
      <div className="min-w-0">
        <div className="task-buttons" role="group" aria-label="Choose a task">
          {tasks.map((item, i) => <button key={item.label} type="button" aria-pressed={i === active} onClick={() => setActive(i)}>{item.label}</button>)}
        </div>
        <div className="task-answer" aria-live="polite" aria-atomic="true"><h3>{task.title}</h3><p>{task.body}</p><Link href={compareHref(task.ids)}>Compare for this task <ArrowRight size={16} aria-hidden /></Link></div>
      </div>
    </section>
  );
}
