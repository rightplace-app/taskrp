// On which computer something was done, for everything that was not done on this one (owner, 2026-12-29). This computer is not
// named. Another one of the person: a cloud and its name. One of somebody else: that person's picture and "Helen's computer",
// without its name, which is theirs.
import { Cloud } from "lucide-react";
import { ActorAvatar, personName, usePeople, type Somebody } from "./people";
import "./otherComputer.css";

interface Known { me: string | undefined; people: ReturnType<typeof usePeople>["people"]; shared: boolean }

/** Whose computer it is: null for the person's own, and for a record of before accounts were kept. */
export const othersAccount = (me: string | undefined, accountId: string | null | undefined): string | null => (accountId && me && accountId !== me ? accountId : null);

export function computerName(all: Known, actor: Somebody & { deviceName?: string | null }): string {
  const other = othersAccount(all.me, actor.accountId);
  return other ? `${personName(all, { kind: "user", accountId: other })}'s computer` : actor.deviceName || "Another computer";
}

/** `here`: whether it was on this computer, as the backend says it; nothing is shown unless that is known to be false. */
export function OtherComputer({ actor, here, className = "" }: { actor: (Somebody & { deviceName?: string | null }) | null | undefined; here: boolean | null | undefined; className?: string }) {
  const all = usePeople();
  if (here !== false || !actor) return null;
  const other = othersAccount(all.me, actor.accountId);
  const name = computerName(all, actor);
  return (
    <span className={`comp-task-computer ${className}`} title={name}>
      {other ? <ActorAvatar actor={{ kind: "user", accountId: other }} size={16} className="comp-task-computer__person" /> : <Cloud size={13} aria-label="On another computer" />}
      <span className="comp-task-computer__name">{name}</span>
    </span>
  );
}
