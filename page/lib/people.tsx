// Who somebody is, as RightPlace shows them (owner, 2026-12-23): a person always has their RightPlace profile picture, an
// agent the icon of its program. Every place of the page that draws a person or an agent uses `ActorAvatar`.
//
// RightPlace gives a page the picture of the person at this computer (`ctx.sdk.avatars.own`; a RightPlace without it gives
// none). It has no picture of other people yet: they show their first letter until it does, and `pictureOf` is the one
// place to change then.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { agentApp, agentIconSvg } from "./agentIcons";

export interface Somebody {
  kind?: string;
  name?: string | null;
  accountId?: string | null;
  agent?: { product?: string } | null;
}

interface People { pictureOf(who: Somebody): string | null }
const PeopleContext = createContext<People>({ pictureOf: () => null });

interface OwnProfile { name: string | null; url: string | null }
const profiles = new WeakMap<object, Promise<OwnProfile | null>>();

/** The profile of the person at this computer, asked once for the page. */
function ownProfile(ctx: object): Promise<OwnProfile | null> {
  let known = profiles.get(ctx);
  if (!known) {
    const own = (ctx as { sdk?: { avatars?: { own?(): Promise<OwnProfile> } } }).sdk?.avatars?.own;
    known = own ? Promise.resolve().then(() => own()).catch(() => null) : Promise.resolve(null);
    profiles.set(ctx, known);
  }
  return known;
}

/** `account`: the person at this computer, as the board's records name them; undefined until it is known. */
export function PeopleProvider({ ctx, account, children }: { ctx: object; account: string | undefined; children: ReactNode }) {
  const [own, setOwn] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void ownProfile(ctx).then((profile) => { if (current) setOwn(profile?.url ?? null); });
    return () => { current = false; };
  }, [ctx]);
  const people = useMemo<People>(() => ({
    // A record without an account is of the time before boards could be shared: the person's own.
    pictureOf: (who) => (who.kind === "user" && (!who.accountId || who.accountId === account) ? own : null),
  }), [own, account]);
  return <PeopleContext.Provider value={people}>{children}</PeopleContext.Provider>;
}

/** The picture, the program's icon or the first letter. `className` is the element's own class; its variants are
 *  `--picture`, `--app` and `--agent`. */
export function ActorAvatar({ actor, className, extra = "", title, letterClass = "" }: { actor: Somebody; className: string; extra?: string; title?: string; letterClass?: string }) {
  const people = useContext(PeopleContext);
  const base = `${className}${extra ? ` ${extra}` : ""}`;
  const icon = agentIconSvg(agentApp({ kind: actor.kind, name: actor.name ?? undefined, agent: actor.agent ?? undefined }));
  if (icon) return <span className={`${base} ${className}--app`} title={title} aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />;
  const picture = people.pictureOf(actor);
  if (picture) return <img className={`${base} ${className}--picture`} src={picture} alt="" title={title} draggable={false} />;
  return <span className={`${base}${actor.kind === "agent" ? ` ${className}--agent` : ""}${letterClass ? ` ${letterClass}` : ""}`} title={title} aria-hidden="true">{((actor.name ?? "").trim()[0] ?? "?").toUpperCase()}</span>;
}

/** The person's picture alone, or null when there is none to show. */
export function usePicture(who: Somebody | null | undefined): string | null {
  const people = useContext(PeopleContext);
  return who ? people.pictureOf(who) : null;
}
