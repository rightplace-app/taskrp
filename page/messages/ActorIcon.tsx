import { Users } from "lucide-react";
import { agentApp, agentIconSvg } from "../lib/agentIcons";
import type { TaskActor } from "../lib/taskActivity";
import type { Party } from "./messagesApi";

/** The icon the Feed shows for the same agent; else the first letter of the name. */
export function ActorIcon({ actor }: { actor: TaskActor | Party }) {
  if (actor.kind === "everyone") return <span className="comp-task-messages__avatar comp-task-messages__avatar--app" aria-hidden="true"><Users /></span>;
  const icon = agentIconSvg(agentApp(actor as TaskActor));
  return icon
    ? <span className="comp-task-messages__avatar comp-task-messages__avatar--app" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />
    : <span className="comp-task-messages__avatar" aria-hidden="true">{((actor.name ?? "").trim()[0] ?? "?").toUpperCase()}</span>;
}
