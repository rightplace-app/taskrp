// @vitest-environment jsdom
// Several people on one board: each with their own picture and name, and a Viewer without anything that edits.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
vi.mock("../../page/table/TaskTableView", () => ({ TaskTableView: () => null }));
vi.mock("../../page/gantt/TaskGanttView", () => ({ TaskGanttView: () => null }));
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { reacted } from "../../page/messages/messagesApi";
import { toFilters, EMPTY_FEED_TOOLBAR } from "../../page/feed/FeedToolbar";
import { ActorAvatar, PeopleProvider, useWho } from "../../page/lib/people";
import { menuFor } from "../../page/lib/readOnly";
import StagesPage from "../../page/pages/StagesPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView ??= () => {};
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 60)); });

const MINE = "data:image/png;base64,AAAA", JAYS = "data:image/png;base64,BBBB";
const person = (accountId: string, name: string, picture: string | null, me: boolean, role = "editor") => ({ accountId, name, picture, role, me });
const ENTRIES = [{ kind: "user", name: "Ryan", accountId: "ryan" }, { kind: "user", name: "Jay", accountId: "jay" }, { kind: "user", name: "You" }, { kind: "agent", name: "Codex" }] as const;
function Entry({ actor }: { actor: (typeof ENTRIES)[number] }) {
  const who = useWho();
  return <p><ActorAvatar actor={actor} size={24} className="x" /><b>{who({ author: actor.name, actor: actor as never })}</b></p>;
}
const drawn = () => [...host.querySelectorAll("p")].map((p) => [p.querySelector("img")?.getAttribute("src") ?? null, p.querySelector("b")!.textContent]);

it("everybody has their own picture and name, and a new one shows at once", async () => {
  let people = [person("jay", "Jay Kim", JAYS, false, "owner"), person("ryan", "Ryan", MINE, true)], changed = () => {};
  const ctx = { sdk: { people: { list: async () => people, onChanged: async (cb: () => void) => { changed = cb; return () => {}; } } } };
  const show = () => act(async () => { root.render(<PeopleProvider ctx={ctx} account={undefined}>{ENTRIES.map((actor, i) => <Entry key={i} actor={actor} />)}</PeopleProvider>); });
  await show(); await settle();
  // The older "You" has no account: it was the owner, who had the board alone.
  expect(drawn()).toEqual([[MINE, "You"], [JAYS, "Jay Kim"], [JAYS, "Jay Kim"], [null, "Codex"]]);
  people = [person("jay", "Jay", MINE, false, "owner"), people[1]];
  await act(async () => { changed(); }); await settle();
  expect(drawn()[1]).toEqual([MINE, "Jay"]);
});

it("an unshared board keeps its older entries the person's own, also where RightPlace has no list", async () => {
  const ctx = { sdk: { avatars: { own: async () => ({ name: "Ryan", url: MINE }) } } };
  await act(async () => { root.render(<PeopleProvider ctx={ctx} account="ryan">{ENTRIES.map((actor, i) => <Entry key={i} actor={actor} />)}</PeopleProvider>); });
  await settle();
  expect(drawn().map(([, name]) => name)).toEqual(["You", "Jay", "You", "Codex"]);
  expect(drawn()[2][0]).toBe(MINE);
});

it("an agent has its nickname and picture, else the title of its conversation, never only its program's name", async () => {
  const agent = (connectionId: string | undefined, name?: string) => ({ kind: "agent" as const, name: "Claude Code", agent: { product: "claude-code", connectionId, name } });
  const entries = [agent("c1", "HQ"), agent("c2", "Fix login"), agent(undefined)];
  let known = [{ connectionId: "c1", name: "Boss", ownName: "HQ", picture: JAYS as string | null, product: "claude-code" }], changed = () => {};
  const asked: string[][] = [];
  const ctx = { sdk: { agentProfiles: { list: async (ids: string[]) => { asked.push(ids); return known; }, onChanged: async (cb: () => void) => { changed = cb; return () => {}; } } } };
  await act(async () => { root.render(<PeopleProvider ctx={ctx} account="ryan">{entries.map((actor, i) => <Entry key={i} actor={actor as never} />)}</PeopleProvider>); });
  await settle();
  expect(drawn()).toEqual([[JAYS, "Boss"], [null, "Fix login"], [null, "Claude Code"]]);
  // One question for everything drawn, and only about agents the records name.
  expect(asked).toEqual([["c1", "c2"]]);
  known = [{ ...known[0], name: "Chief", picture: null }];
  await act(async () => { changed(); }); await settle();
  expect(drawn()[0]).toEqual([null, "Chief"]);
});

it("one's own reaction comes and goes beside another person's", () => {
  const jay = { kind: "user" as const, name: "Jay", accountId: "jay" };
  const start = [{ emoji: "👍", count: 1, mine: false, actors: [jay] }];
  const ryan = { kind: "user" as const, name: "You", accountId: "ryan" };
  const added = reacted(start, { emoji: "👍" }, true, ryan, 1);
  expect([added[0].count, added[0].mine, added[0].actors![0]]).toEqual([2, true, jay]);
  expect(reacted(added, { emoji: "👍" }, false, ryan, 1)).toEqual(start);
});

it("the Feed asks for one person by account, and for one's own also by the older name", () => {
  const of = (who: string) => toFilters({ ...EMPTY_FEED_TOOLBAR, who }, "ryan").actor;
  expect([of("account:jay"), of("account:ryan"), of("name:Codex")]).toEqual([{ accountId: "jay" }, { accountId: "ryan", name: "You" }, { name: "Codex" }]);
});

it("a Viewer moves through the list, opens tickets and copies, and changes nothing", async () => {
  const ticket = (id: string) => ({ id, title: id, status: "todo", labels: [], children: [], content: "" });
  const read = ["getStage", "listGroups", "listMessageThreads", "listDecisions", "listFeed"];
  const answers: Record<string, unknown> = {
    getStage: { id: "r1", title: "Board", tasks: [ticket("a"), ticket("b")], relations: [], labels: [], ticketPrefix: "T" },
    listGroups: { groups: [{ id: "default", title: "Tasks" }], assignment: {}, folders: [] },
    listMessageThreads: { items: [], next: null, folders: [], counts: {}, account: "jay" },
    listDecisions: { items: [], next: null, total: 0, counts: { open: 0, waiting: 0, settled: 0 } }, listFeed: { items: [], next: null },
  };
  const calls: string[] = [], ui = new Map<string, unknown>([["rp:stageViewMode:r1", "list"]]);
  const board = (access: string) => ({
    resourceId: "r1", projectId: "p1", resource: { access, shared: true },
    methods: new Proxy({}, { get: (_t, name: string) => async () => { const verb = name.split(".").pop()!; if (!read.includes(verb) && !/^(list|get|comment|group|attachmentCounts)/.test(verb)) calls.push(verb); return structuredClone(answers[verb] ?? []); } }),
    sdk: { viewState: { get: async (k: string) => ui.get(k) ?? null, set: async (k: string, v: unknown) => { ui.set(k, v); }, delete: async () => {} } },
  });
  const show = async (access: string) => {
    await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={board(access) as never}><StagesPage key={access} stageId="r1" /></AppletCtxProvider></ConfirmProvider>); });
    await settle(); await settle();
  };
  const field = (i: number) => host.querySelectorAll<HTMLTextAreaElement>(".stage-todo__item-input")[i];
  const key = (name: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  await show("read");
  await act(async () => { field(0).focus(); });
  await settle();
  await key("Enter"); await key("Tab"); await key("Backspace"); await key("ArrowDown");
  await settle();
  expect([field(0).readOnly, host.querySelectorAll(".stage-todo__item").length, document.activeElement === field(1), calls]).toEqual([true, 2, true, []]);
  expect(host.querySelector<HTMLButtonElement>(".stage-todo__item-status-btn")!.disabled).toBe(true);
  const menu = async () => {
    await act(async () => { host.querySelector(".stage-todo__item")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    return [...document.querySelectorAll(".comp-context-menu__item")].map((el) => el.textContent);
  };
  expect(await menu()).toEqual(["Copy context"]);
  await show("write");
  expect([field(0).readOnly, (await menu()).length > 3]).toEqual([false, true]);
  expect(menuFor(true, [{ label: "Open" }, { label: "Remove line" }])).toEqual([{ label: "Open" }]);
});
