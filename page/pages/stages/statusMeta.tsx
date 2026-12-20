// Shared Stage status labels and icons.
//
// Used by the task detail editor.

import { AlertOctagon, CheckCircle2, Circle, Loader2, MessageSquare, Minus, SignalHigh, SignalLow, SignalMedium, XCircle } from "lucide-react";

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
  "canceled": XCircle,
};

export const STATUS_CLASS: Record<string, string> = {
  "backlog": "opacity-30",
  "todo": "text-foreground/60",
  "in-progress": "text-blue-500 animate-spin [animation-duration:0.5s]",
  "review": "text-yellow-500",
  "done": "text-emerald-500",
  "canceled": "text-muted-foreground",
};

export const STATUS_COLOR: Record<string, string> = {
  "backlog": "opacity-40",
  "todo": "opacity-80",
  "in-progress": "text-blue-500",
  "review": "text-yellow-500",
  "done": "text-emerald-500",
  "canceled": "text-muted-foreground",
};

export const STATUS_OPTIONS = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in-progress", label: "In Progress" },
  { value: "review", label: "Review" },
  { value: "done", label: "Done" },
  { value: "canceled", label: "Canceled" },
] as const;

/** Finished: done or canceled (a canceled ticket no longer holds anything up). */
export function isFinishedStatus(status: string): boolean {
  return status === "done" || status === "canceled";
}

// Priority: Linear's five levels; "none" is the absent value.
export const PRIORITY_OPTIONS = [
  { value: "none", label: "No priority" },
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
] as const;

export const PRIORITY_ICON: Record<string, typeof Circle> = {
  "none": Minus,
  "urgent": AlertOctagon,
  "high": SignalHigh,
  "medium": SignalMedium,
  "low": SignalLow,
};

export const PRIORITY_CLASS: Record<string, string> = {
  "none": "text-muted-foreground",
  "urgent": "text-red-500",
  "high": "text-orange-500",
  "medium": "text-foreground/80",
  "low": "text-muted-foreground",
};

/** Sort rank: urgent first, no priority last. */
export function priorityRank(priority: string | undefined): number {
  const order = ["urgent", "high", "medium", "low"];
  const index = priority ? order.indexOf(priority) : -1;
  return index < 0 ? order.length : index;
}
