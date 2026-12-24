// @vitest-environment jsdom
// Views of the board that stay while another one is shown.
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KeptViews } from "../../page/lib/KeptViews";
import { useChangeEffect } from "../../page/lib/useChangeEffect";
import { taskOrderIn } from "../../page/table/taskSelection";
import { useDecisions } from "../../page/decisions/decisionsApi";
import { useFeed } from "../../page/feed/useFeed";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });
const show = (shown: string, view: React.ReactNode) => act(async () => { root.render(<KeptViews shown={shown}>{view}</KeptViews>); });

const heard = vi.fn(), rendered = vi.fn(), changed = vi.fn(), again = vi.fn();
function View({ name }: { name: string }) {
  rendered(name);
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const listen = () => heard(name);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [name]);
  useChangeEffect(() => changed(name), () => again(name), [name]);
  return <><input aria-label={name} value={typed} onChange={(e) => setTyped(e.target.value)} /><div data-rp-type="stage.task" data-rp-id={`${name}-1`} /></>;
}
const key = () => { heard.mockClear(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete" })); return heard.mock.calls.map(([name]) => name); };

it("a view that is not shown keeps its state, sleeps, and is no part of a selection", async () => {
  await show("a", <View name="a" />);
  const input = host.querySelector<HTMLInputElement>('[aria-label="a"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "half"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await show("b", <View name="b" />);
  // Neither its keys nor its rows: a range of tickets, and what is deleted with it, is what the person sees.
  const type = host.querySelector<HTMLElement>("[data-rp-id]")!.dataset.rpType;
  expect([key(), taskOrderIn(host, type)]).toEqual([["b"], ["b-1"]]);
  rendered.mockClear();
  await show("b", <View name="b" />);
  expect(rendered.mock.calls).toEqual([["b"]]);
  // While it is not known how to open it, it shows as it was.
  await show("a", null);
  expect([host.querySelector('[aria-label="a"]') === input, input.value, input.closest("[data-kept]")!.getAttribute("data-kept"), key()]).toEqual([true, "half", "shown", ["a"]]);
  expect([changed.mock.calls, again.mock.calls]).toEqual([[["a"], ["b"]], [["a"]]]);
});

it("eight views stay, and the one not shown for longest goes first", async () => {
  for (const name of ["0", "1", "2", "3", "4", "5", "6", "7", "0", "8"]) await show(name, <View name={name} />);
  expect([...host.querySelectorAll("input")].map((el) => el.getAttribute("aria-label"))).toEqual(["0", "2", "3", "4", "5", "6", "7", "8"]);
});

it("Decisions and the Feed show what they had at once, and read it again behind it", async () => {
  let title = "first";
  const wait: (() => void)[] = [];
  const answer = async <T,>(value: T) => { await new Promise<void>((done) => wait.push(done)); return value; };
  const ctx = { resourceId: "r1", methods: {
    "@rightplace/task.listDecisions": () => answer({ items: [{ id: "d1", question: title, state: "open" }], next: null }),
    "@rightplace/task.listFeed": () => answer({ items: [{ id: "f1", at: 1, kind: "log", actor: { kind: "agent", name: title } }], next: null }),
  } };
  const FILTERS = {};
  const Lists = () => {
    const decisions = useDecisions(ctx, "r1", "open"), feed = useFeed(ctx, "r1", FILTERS);
    return <p>{[decisions.loading ? "…" : decisions.items.map((d) => d.question).join(), feed.loading ? "…" : feed.items.map((f) => f.actor.name).join()].join(" ")}</p>;
  };
  const lists = <Lists />;
  const text = () => host.querySelector("p")!.textContent;
  const arrive = () => act(async () => { wait.splice(0).forEach((done) => done()); await new Promise((done) => setTimeout(done, 0)); });
  await show("lists", lists);
  expect(text()).toBe("… …");
  await arrive();
  expect(text()).toBe("first first");
  await show("other", <i />);
  title = "second";
  await show("lists", lists);
  expect(text()).toBe("first first");
  await arrive();
  expect(text()).toBe("second second");
});
