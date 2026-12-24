// The words of the Messages view: who, to whom, how far.
import { actorLabel, type TaskActor } from "../lib/taskActivity";
import { partyKey, type Delivery, type Message, type Party, type Reach } from "./messagesApi";

export const nameOf = (actor: TaskActor) => actorLabel({ author: actor.name, actor });

export function fullTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** The time of a message in an open thread: today only the clock. */
export function shortTime(at: number, now: number = Date.now()): string {
  const date = new Date(at);
  if (date.toDateString() === new Date(now).toDateString()) return date.toLocaleTimeString(undefined, { timeStyle: "short" });
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "to you, Release work". `account`: the person who reads. */
export function toWhom(message: Pick<Message, "to">, account: string | undefined, names: ReadonlyMap<string, string>): string {
  if (message.to.length === 0) return "";
  const one = (party: Party) => {
    if (party.kind === "everyone") return "everyone";
    if (party.kind === "user" && party.accountId === account) return "you";
    return party.name || names.get(partyKey(party)) || "someone else";
  };
  return `to ${[...new Set(message.to.map(one))].join(", ")}`;
}

/** How a message gets to an agent, said before it is written (as on a decision card). */
export const REACH: Record<string, string> = { listening: "Listening now", contact: "Gets it at its next step", none: "Not connected", null: "On another computer" };

const LATER: Record<string, string> = { listening: "", contact: "gets it at its next step", none: "not connected", null: "runs on another computer" };

/** Under one's own message: "Waiting · gets it at its next step", "Picked up 14:06". `named`: several agents have it. */
export function deliveryText(delivery: Delivery, named: boolean): string {
  const state = delivery.pickedUpAt !== null ? `Picked up ${shortTime(delivery.pickedUpAt)}` : ["Waiting", LATER[String(delivery.reach ?? null)]].filter(Boolean).join(" · ");
  return named ? `${delivery.to.name}: ${state}` : state;
}

/** What the person pastes to an agent RightPlace cannot reach. */
export function pasteText(message: Pick<Message, "id" | "body">, title: string, resourceId: string): string {
  return [
    `Message to you in "${title}" on a RightPlace Task board:`,
    "",
    message.body,
    "",
    `Pick it up first (your receipt): @rightplace/task.pickUpMessages ${JSON.stringify({ resourceId, ids: [message.id] })}`,
    `Then answer in the thread: @rightplace/task.sendMessage ${JSON.stringify({ resourceId, replyTo: message.id, body: "…" })}`,
  ].join("\n");
}

export type { Reach };
