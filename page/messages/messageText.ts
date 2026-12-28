// The words of the Messages view: who, to whom, how far.
import { agoLabel } from "../feed/feedText";
import { partyKey, type Delivery, type Message, type Party, type Reach } from "./messagesApi";

export function fullTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** "to you, Release work". `account`: the person who reads. */
export function toWhom(message: Pick<Message, "to">, account: string | undefined, names: ReadonlyMap<string, string>): string {
  if (message.to.length === 0) return "";
  return `to ${[...new Set(message.to.map((party) => partyText(party, account, names)))].join(", ")}`;
}

/** One of those a message goes to. */
export function partyText(party: Party, account: string | undefined, names: ReadonlyMap<string, string>): string {
  if (party.kind === "everyone") return "everyone";
  if (party.kind === "user" && party.accountId === account) return "you";
  return names.get(partyKey(party)) || party.name || "someone else";
}

/** How a message gets to an agent, said before it is written (as on a decision card). */
export const REACH: Record<string, string> = { listening: "Listening now", contact: "Gets it at its next step", none: "Not connected", null: "On another computer" };

const LATER: Record<string, string> = { listening: "", contact: "gets it at its next step", none: "not connected", null: "runs on another computer" };

/** A message nobody picked up for this long is shown as one that waits too long (owner, 2026-12-24). */
const LATE_MS = 5 * 60_000;
export const isLate = (since: number, now: number) => now - since >= LATE_MS;

/** Under one's own message, and in the tip of its mark: "Waiting · gets it at its next step", "Picked up 5m ago". `name`: whose it is, where several agents have it. */
export function deliveryText(delivery: Delivery, name: string | null, now?: number): string {
  const state = delivery.pickedUpAt !== null ? `Picked up ${agoLabel(delivery.pickedUpAt, now)}` : ["Waiting", LATER[String(delivery.reach ?? null)]].filter(Boolean).join(" · ");
  return name ? `${name}: ${state}` : state;
}

/** What the person pastes to an agent RightPlace cannot reach. */
export function pasteText(message: Pick<Message, "id" | "body">, title: string, resourceId: string): string {
  return [
    `Message to you in "${title}" on a RightPlace Task board:`,
    "",
    message.body,
    "",
    `Pick it up first (your receipt; next: what you do now, in a few words): @rightplace/task.pickUpMessages ${JSON.stringify({ resourceId, ids: [message.id], next: "…" })}`,
    `Then answer in the thread: @rightplace/task.sendMessage ${JSON.stringify({ resourceId, replyTo: message.id, body: "…" })}`,
  ].join("\n");
}

export type { Reach };
