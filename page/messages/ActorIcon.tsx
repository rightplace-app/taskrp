import { Users } from "lucide-react";
import { ActorAvatar } from "../lib/people";
import type { TaskActor } from "../lib/taskActivity";
import type { Party } from "./messagesApi";

/** Who a message is from or goes to; everyone is a group. */
export function ActorIcon({ actor }: { actor: TaskActor | Party }) {
  if (actor.kind === "everyone") return <span className="comp-task-messages__avatar comp-task-messages__avatar--app" aria-hidden="true"><Users /></span>;
  return <ActorAvatar actor={actor} className="comp-task-messages__avatar" />;
}
