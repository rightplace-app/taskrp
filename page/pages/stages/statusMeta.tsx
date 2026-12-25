// A ticket's status and priority: value, label, icon and colour, one definition for every view.

import { createContext, useContext } from "react";
import type { SidebarItem } from "@rightplace/applet-sdk/v2";
import { AlertOctagon, CheckCircle2, Circle, Eye, Minus, SignalHigh, SignalLow, SignalMedium, XCircle } from "lucide-react";
import "./status-icon.css";

type StatusIconType = typeof Circle;
interface GlyphProps { size?: number; className?: string }

// Lucide has neither a dotted circle nor one that is half filled.
function CircleDotted({ size = 24, className }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="12" cy="12" r="10" strokeDasharray="1.5 3.5" />
    </svg>
  );
}

function CircleHalf({ size = 24, className }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export const STATUS_OPTIONS = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "Todo" },
  { value: "in-progress", label: "In Progress" },
  { value: "review", label: "Review" },
  { value: "done", label: "Done" },
  { value: "canceled", label: "Canceled" },
] as const;

export const STATUS_LABEL: Record<string, string> = Object.fromEntries(STATUS_OPTIONS.map((status) => [status.value, status.label]));

// The speech bubble is for comments only: Review is an eye.
export const STATUS_ICON: Record<string, StatusIconType> = {
  "backlog": CircleDotted as unknown as StatusIconType,
  "todo": Circle,
  "in-progress": CircleHalf as unknown as StatusIconType,
  "review": Eye,
  "done": CheckCircle2,
  "canceled": XCircle,
};

export const STATUS_COLOR: Record<string, string> = {
  "backlog": "text-muted-foreground",
  "todo": "text-foreground opacity-80",
  "in-progress": "text-blue-500",
  "review": "text-yellow-500",
  "done": "text-emerald-500",
  "canceled": "text-muted-foreground",
};

/** The same icons for a row of the app's sidebar, which takes Lucide names and tones. */
export const STATUS_SIDEBAR: Record<string, Pick<SidebarItem, "icon" | "iconTone">> = {
  "backlog": { icon: "CircleDashed", iconTone: "muted" },
  "todo": { icon: "Circle" },
  "in-progress": { icon: "Contrast", iconTone: "blue" },
  "review": { icon: "Eye", iconTone: "amber" },
  "done": { icon: "CircleCheck", iconTone: "green" },
  "canceled": { icon: "CircleX", iconTone: "muted" },
};

/** The tickets an agent is working on right now: the only ones whose icon moves. */
export const WorkingTasksContext = createContext<ReadonlySet<string>>(new Set());

/** A ticket's status icon. With `taskId` it breathes slowly while an agent is on that ticket. */
export function StatusIcon({ status, size = 14, taskId, className = "" }: { status: string; size?: number; taskId?: string; className?: string }) {
  const working = useContext(WorkingTasksContext);
  const Icon = STATUS_ICON[status] ?? Circle;
  const moving = !!taskId && status === "in-progress" && working.has(taskId);
  return <Icon size={size} className={`rp-status-icon ${STATUS_COLOR[status] ?? "opacity-70"}${moving ? " rp-status-icon--working" : ""} ${className}`.trim()} />;
}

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
