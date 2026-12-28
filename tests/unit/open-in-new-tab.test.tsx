// @vitest-environment jsdom
// "Open in new tab" and a click on a name (owner, 2026-12-27).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActorName, PeopleProvider } from "../../page/lib/people";
import { linkOf, newTabItem } from "../../page/lib/openInNewTab";
import { menuFor } from "../../page/lib/readOnly";
import { linkedItem } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

it("opens another tab of the board at the item, also when one with that item is open", () => {
  vi.useFakeTimers({ now: 1_000 });
  const openResource = vi.fn(async (_: { resourceId: string; tabPath: string }) => {});
  const ctx = { resourceId: "r1", sdk: { workspaces: { openResource } } };
  const press = () => newTabItem(ctx, "view", "messages:f 1")[0].onAction!();
  press(); vi.setSystemTime(2_000); press();
  const [first, second] = openResource.mock.calls.map(([args]) => args.tabPath);
  expect(first).toMatch(/^\/tab\/resource\/r1\?/);
  expect(first).not.toBe(second);
  expect([linkedItem(first, "view"), linkedItem(first, "task")]).toEqual(["messages:f 1", null]);
});

it("is offered to who may only look, and not where RightPlace opens no tabs", () => {
  const items = newTabItem({ resourceId: "r1", sdk: { workspaces: { openResource: async () => {} } } }, "task", "t1");
  expect(menuFor(true, items)).toHaveLength(1);
  expect(newTabItem({ resourceId: "r1", sdk: {} }, "task", "t1")).toEqual([]);
});

it("a comment, a file or a line of the log opens its ticket, an event its pipeline", () => {
  expect(linkOf({ type: "task.item", id: "t1" })).toEqual({ kind: "task", id: "t1" });
  expect(linkOf({ type: "task.comment", id: "c1", taskId: "t1" })).toEqual({ kind: "task", id: "t1" });
  expect(linkOf({ type: "task.feed.pipeline", id: "e1", pipelineId: "p1" })).toEqual({ kind: "pipeline", id: "p1" });
  expect(linkOf({ type: "task.label", id: "l1" })).toBeNull();
});

it("a click on a name opens the window about them, and not the row it stands in", async () => {
  const open = vi.fn(async () => {}), row = vi.fn();
  const known = { connectionId: "c1", name: "Boss", ownName: "HQ", picture: null, product: "claude-code" };
  const sdk = { participants: { open }, agentProfiles: { list: async () => [known], onChanged: async () => () => {} } };
  const actors = [{ kind: "agent", name: "HQ", agent: { connectionId: "c1" } }, { kind: "user", name: "Jay", accountId: "jay" },
    { kind: "agent", name: "Somebody else's", agent: { connectionId: "c9" } }, { kind: "everyone", name: "Everyone" }];
  const show = (ctx: object) => act(async () => { root.render(<PeopleProvider ctx={ctx} account="ryan"><div onClick={row}>{actors.map((actor, i) => <ActorName key={i} actor={actor}>{actor.name}</ActorName>)}</div></PeopleProvider>); await new Promise((done) => setTimeout(done, 20)); });
  await show({ sdk });
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.map((button) => button.textContent)).toEqual(["HQ", "Jay"]);
  await act(async () => buttons.forEach((button) => button.click()));
  expect([open.mock.calls, row.mock.calls.length]).toEqual([[[{ connectionId: "c1" }], [{ accountId: "jay" }]], 0]);
  await show({ sdk: {} });
  expect(host.querySelector("button")).toBeNull();
});
