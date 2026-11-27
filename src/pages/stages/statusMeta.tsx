// Shared Stage status labels and icons.
//
// Used by the task detail editor.

import { CheckCircle2, Circle, Loader2, MessageSquare } from "lucide-react";

export function CircleDotted({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="12" cy="12" r="10" strokeDasharray="1.5 3.5" />
    </svg>
  );
}

export const STATUS_ICON: Record<string, typeof Circle> = {
  "backlog": CircleDotted as unknown as typeof Circle,
  "todo": Circle,
  "in-progress": Loader2,
  "review": MessageSquare,
  "done": CheckCircle2,
};

export const STATUS_CLASS: Record<string, string> = {
  "backlog": "opacity-30",
  "todo": "text-foreground/60",
  "in-progress": "text-blue-500 animate-spin [animation-duration:0.5s]",
  "review": "text-yellow-500",
  "done": "text-emerald-500",
};

export const STATUS_COLOR: Record<string, string> = {
  "backlog": "opacity-40",
  "todo": "opacity-80",
  "in-progress": "text-blue-500",
  "review": "text-yellow-500",
  "done": "text-emerald-500",
};

export const STATUS_OPTIONS = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in-progress", label: "In Progress" },
  { value: "review", label: "Review" },
  { value: "done", label: "Done" },
] as const;
