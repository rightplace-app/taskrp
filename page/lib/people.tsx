// Who somebody is, as RightPlace shows them (owner, 2026-12-23): a person always has their RightPlace profile picture, an
// agent the nickname and picture its person gave it in Connections (owner, 2026-12-27), else the title of its conversation
// and the icon of its program. Every place of the page that draws or names a person or an agent takes it from here.
//
// A person is drawn by RightPlace's own `PersonAvatar` (owner, 2026-12-24): it knows who can use the board and follows a
// new picture or name by itself. People are told apart by their account, never by a name; "You" is only ever written on
// the screen, since on somebody else's it means somebody else.
import * as RightPlaceUI from "@rightplace/ui";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { agentApp, agentIconSvg } from "./agentIcons";
import { actorLabel, type TaskActor } from "./taskActivity";

export interface Somebody {
  kind?: string;
  name?: string | null;
  accountId?: string | null;
  agent?: { product?: string; connectionId?: string | null; name?: string | null } | null;
}

// Taken from the whole module: a page that imports a name an older Core UI does not have would not load at all there.
const ui = RightPlaceUI as Partial<Pick<typeof RightPlaceUI, "PersonAvatar" | "usePeople" | "AgentAvatar" | "useAgents">>;

/** Letters, for a RightPlace that has no avatars to give. */
const Letters: typeof RightPlaceUI.PersonAvatar = ({ person, size = 24, className, title }) => (
  <span aria-hidden className={className} title={title} style={{
    display: "inline-flex", flex: "none", alignItems: "center", justifyContent: "center", width: size, height: size,
    borderRadius: Math.min(10, Math.round(size * 0.22)), fontSize: Math.round(size * 0.38), fontWeight: 700, lineHeight: 1,
    background: "color-mix(in srgb, var(--foreground) 10%, transparent)",
  }}>{(person === "me" ? "" : person.name ?? "").trim().charAt(0).toUpperCase() || "?"}</span>
);
const PersonAvatar = ui.PersonAvatar ?? Letters;
const NOBODY: RightPlaceUI.People = { people: [], me: null, known: false };
const usePeopleOf: typeof RightPlaceUI.usePeople = ui.usePeople ?? (() => NOBODY);
const AgentAvatar = ui.AgentAvatar;
const NO_AGENT: RightPlaceUI.FindAgent = () => undefined;
const useAgentsOf: typeof RightPlaceUI.useAgents = ui.useAgents ?? (() => NO_AGENT);

interface People {
  ctx: object;
  /** The person at this computer, by account; undefined until it is known, and where nobody is signed in. */
  me: string | undefined;
  /** Everybody who can use the board; empty while it is not known. */
  people: RightPlaceUI.People["people"];
  /** Others use the board too. */
  shared: boolean;
  /** An agent of this account by its connection id, as Connections shows it; not one of somebody else. */
  agent: RightPlaceUI.FindAgent;
}
type Known = Pick<People, "me" | "people" | "shared">;
const PeopleContext = createContext<People>({ ctx: {}, me: undefined, people: [], shared: false, agent: NO_AGENT });

/** `account`: the person at this computer as the board's own records name them, for a RightPlace that has no list. */
export function PeopleProvider({ ctx, account, children }: { ctx: object; account: string | undefined; children: ReactNode }) {
  const { people, me } = usePeopleOf(ctx);
  const agent = useAgentsOf(ctx);
  const own = me?.accountId ?? account;
  const shared = people.length > 1 || (ctx as { resource?: { shared?: boolean } }).resource?.shared === true;
  const value = useMemo<People>(() => ({ ctx, me: own, people, shared, agent }), [ctx, own, people, shared, agent]);
  return <PeopleContext.Provider value={value}>{children}</PeopleContext.Provider>;
}

export const usePeople = () => useContext(PeopleContext);

/** For what stands above the provider: whether the person at this computer is owner or admin of the board (on one nobody
 *  shares, they are), and the owner's account on a shared one. */
export function useStanding(ctx: object): { manages: boolean; owner: string | undefined } {
  const { people } = usePeopleOf(ctx);
  const shared = people.length > 1 || (ctx as { resource?: { shared?: boolean } }).resource?.shared === true;
  const role = people.find((person) => person.me)?.role;
  return { manages: !shared || role === "owner" || role === "admin", owner: shared ? people.find((person) => person.role === "owner")?.accountId : undefined };
}

/** Whose account an entry is. One without an account is from before entries kept it, when only the board's owner used it. */
const accountOf = ({ me, people, shared }: Known, who: Somebody): string | undefined =>
  who.accountId ?? (shared ? people.find((person) => person.role === "owner")?.accountId : me);

/** Whether `who` is the person at this computer. */
export const isMe = (all: Known, who: Somebody): boolean =>
  who.kind === "user" && (accountOf(all, who) ?? (all.shared ? null : undefined)) === all.me;

/** What a person is called on this screen. */
export function personName(all: Known, who: Somebody): string {
  if (isMe(all, who)) return "You";
  const account = accountOf(all, who);
  const known = account ? all.people.find((person) => person.accountId === account)?.name : undefined;
  return known || (who.name && who.name !== "You" ? who.name : "Somebody");
}

/** The name to write into a text that others read: never "You". */
export function writtenName(all: Known, who: Somebody): string {
  const mine = isMe(all, who) ? all.people.find((person) => person.me)?.name : undefined;
  return mine || (who.name && who.name !== "You" ? who.name : who.kind === "user" && !isMe(all, who) ? personName(all, who) : who.name ?? "");
}

/** What an agent is called on this screen: its nickname, else the title of its conversation. Empty for one without a name. */
export const agentName = (all: Pick<People, "agent">, who: Somebody): string =>
  all.agent(who.agent?.connectionId)?.name || who.agent?.name || who.name || "";

/** Names whoever made an entry: "You", another person by the name they have now, an agent by its nickname or title. */
export function useWho(): (entry: { author: string; authorKind?: string; actor?: TaskActor }) => string {
  const all = usePeople();
  return useCallback((entry) => {
    const kind = entry.actor?.kind ?? entry.authorKind;
    return kind === "user" ? personName(all, { ...entry.actor, kind, name: entry.actor?.name || entry.author }) : actorLabel(entry, all.agent(entry.actor?.agent?.connectionId)?.name);
  }, [all]);
}

export interface ActorAvatarProps {
  actor: Somebody;
  /** Width and height of a person's; an agent's come with `className`. */
  size: number;
  /** The element's own class; its variants are `--person`, `--app` and `--agent`. */
  className: string;
  /** More classes for an agent's. */
  extra?: string;
  title?: string;
  letterClass?: string;
}

interface Opener { resourceId?: string | null; sdk?: { participants?: { open(who: ({ accountId: string } | { connectionId: string }) & { resourceId?: string }): Promise<void> } } }

/** Opens RightPlace's window about somebody (owner, 2026-12-27); null where it has none, or nothing to show: an agent of
 *  somebody else, a person without an account. */
export function useOpenActor(): (who: Somebody) => (() => void) | null {
  const all = usePeople();
  return useCallback((who) => {
    const { resourceId, sdk } = all.ctx as Opener;
    const open = sdk?.participants?.open;
    const connectionId = who.kind === "agent" ? all.agent(who.agent?.connectionId)?.connectionId : undefined;
    const accountId = who.kind === "user" ? accountOf(all, who) : undefined;
    const target = connectionId ? { connectionId } : accountId ? { accountId } : null;
    // The widget's page has no Resource of its own: it names the board (RightPlace takes that from Core UI 0.111.0 on).
    return open && target ? () => void open(resourceId ? { ...target, resourceId } : target).catch((error) => console.warn("[task] no window:", error)) : null;
  }, [all]);
}

/** A name; a click on it opens the window about them. Not for a place inside a button. */
export function ActorName({ actor, className = "", children }: { actor: Somebody; className?: string; children: ReactNode }) {
  const open = useOpenActor()(actor);
  if (!open) return <span className={className}>{children}</span>;
  return (
    <button type="button" className={`${className} comp-task-actor`} title="Show details"
      onClick={(event) => { event.stopPropagation(); open(); }} onKeyDown={(event) => event.stopPropagation()}>{children}</button>
  );
}

/** The person's picture; the agent's, else its program's icon or the first letter. */
export function ActorAvatar({ actor, size, className, extra = "", title, letterClass = "" }: ActorAvatarProps) {
  const all = usePeople();
  if (actor.kind === "user") {
    const account = accountOf(all, actor);
    // Where nobody is listed, as in the widget, RightPlace still knows the person at this computer.
    const listed = all.people.some((person) => person.accountId === account);
    const person = !listed && isMe(all, actor) ? "me" : { accountId: account, name: actor.name === "You" ? null : actor.name };
    return <PersonAvatar ctx={all.ctx} person={person} size={size} title={title} className={`${className} ${className}--person`} />;
  }
  const connectionId = actor.agent?.connectionId;
  // Its size and shape are its own, as a person's are.
  if (AgentAvatar && all.agent(connectionId)?.picture) return <AgentAvatar ctx={all.ctx} agent={{ connectionId, name: actor.name }} size={size} title={title} className={`${className} ${className}--person`} />;
  const base = `${className}${extra ? ` ${extra}` : ""}`;
  const icon = agentIconSvg(agentApp({ kind: actor.kind, name: actor.name ?? undefined, agent: actor.agent ?? undefined }));
  if (icon) return <span className={`${base} ${className}--app`} title={title} aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />;
  return <span className={`${base}${actor.kind === "agent" ? ` ${className}--agent` : ""}${letterClass ? ` ${letterClass}` : ""}`} title={title} aria-hidden="true">{((actor.name ?? "").trim()[0] ?? "?").toUpperCase()}</span>;
}
