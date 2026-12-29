// @vitest-environment jsdom
// Who is part of a thread: the pictures under its title, and the list with who else can read it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const board = vi.hoisted(() => ({ people: [] as { accountId: string; name: string; role: string; me?: boolean }[] }));
vi.mock("@rightplace/ui", async (load) => ({ ...(await load<object>()), usePeople: () => ({ people: board.people, me: board.people.find((one) => one.me) ?? null, known: true }) }));
import { ConfirmProvider } from "@rightplace/ui";
import { PeopleProvider } from "../../page/lib/people";
import { Participants, type Participant } from "../../page/messages/Participants";

let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const show = (participants: Participant[]) => act(async () => { root.render(<ConfirmProvider><PeopleProvider ctx={{ sdk: {} }} account="a"><Participants participants={participants} /></PeopleProvider></ConfirmProvider>); });
const lines = () => [...document.querySelectorAll(".comp-task-participants__person")].map((row) => [row.querySelector(".comp-task-participants__name")!.textContent, row.querySelector(".comp-task-participants__note")!.textContent]);

it("lists who takes part, then who else can read, owner and admin first", async () => {
  board.people = [{ accountId: "m", name: "Mia", role: "member" }, { accountId: "a", name: "Ann", role: "owner", me: true }, { accountId: "d", name: "Dan", role: "admin" }, { accountId: "h", name: "Helen", role: "member" }];
  await show([{ kind: "agent", name: "Builder", agent: { connectionId: "c1" }, wrote: 3 }, { kind: "user", accountId: "a", name: "Ann", wrote: 1 }, { kind: "user", accountId: "h", name: "Helen", wrote: 0 }]);
  const row = host.querySelector<HTMLButtonElement>(".comp-task-participants")!;
  expect(row.getAttribute("aria-label")).toBe("3 in this thread: Builder, You, Helen");
  expect(row.querySelector(".comp-task-participants__row")!.children).toHaveLength(3);
  await act(async () => row.click());
  expect(lines()).toEqual([["Builder", "3 messages"], ["You", "Owner · 1 message"], ["Helen", "Not written yet"], ["Dan", "Admin"], ["Mia", ""]]);
  expect(document.body.textContent).toContain("Everyone on this board can read this.");
});

it("on a board nobody shares it says nothing of others; many stand as a number", async () => {
  board.people = [{ accountId: "a", name: "Ann", role: "owner", me: true }];
  await show(Array.from({ length: 10 }, (_, i) => ({ kind: "agent" as const, name: `Agent ${i}`, agent: { connectionId: `c${i}` }, wrote: 1 })));
  expect(host.querySelector(".comp-task-participants__row")!.children).toHaveLength(7);
  expect(host.querySelector(".comp-task-participants__more")!.textContent).toBe("+3");
  await act(async () => host.querySelector<HTMLButtonElement>(".comp-task-participants")!.click());
  expect(lines()).toHaveLength(10);
  expect(document.body.textContent).not.toContain("can read");
});
