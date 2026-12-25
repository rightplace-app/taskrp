// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderCommentMarkdown } from "../../page/lib/commentMarkdown";
import { agentAddress, distinct, itemAddress, placeOf, resourceAddress, ticketAddress, ticketToken, triggerIn, withLinks, withoutLinks } from "../../page/mentions/mentionText";

describe("what is typed", () => {
  const at = (text: string) => { const found = triggerIn(text); return found && [found.sign, found.query, found.from]; };
  it("begins at the start of a word", () => {
    expect(at("/")).toEqual(["/", "", 0]);
    expect(at("먼저 /리액션 달")).toEqual(["/", "리액션 달", 3]);
    expect(at("(@Work")).toEqual(["@", "Work", 1]);
    expect(at("one\n/750")).toEqual(["/", "750", 4]);
  });
  it("is no mention in an address, a path or between words", () => {
    for (const text of ["그리고/또는", "https://a.b", "https:/", "files/x", "/Users/ryan", "a@b.c", "/ ", "@ x", "/two  spaces", ""]) expect([text, at(text)]).toEqual([text, null]);
  });
  it("is not asked again after one that is complete", () => {
    const mentions = [{ token: "@HQ", address: "mention:agent/1" }];
    expect([triggerIn("@HQ", mentions), triggerIn("@HQ do it", mentions), triggerIn("@H", mentions)?.query]).toEqual([null, null, "H"]);
  });
});

describe("what is stored", () => {
  const ticket = { token: ticketToken("TASK-7", "[개발]  Import\nof banks"), address: ticketAddress("board", "t7") };
  const agent = { token: "@[상주개발] Task", address: agentAddress("c-1") };
  it("has links in place of the words, and the words again to change it", () => {
    const text = `${agent.token}가 ${ticket.token}을 먼저. \\ and [x]`;
    const stored = withLinks(text, [ticket, agent]);
    expect(stored).toBe("[@\\[상주개발\\] Task](mention:agent/c-1)가 [TASK-7 \\[개발\\] Import of banks](https://rightplace.app/open#/resource/board?item=task:t7)을 먼저. \\ and [x]");
    expect(withoutLinks(stored)).toEqual({ text, mentions: [agent, ticket] });
    expect(withoutLinks("see [this](https://a.b)")).toEqual({ text: "see [this](https://a.b)", mentions: [] });
  });
  it("keeps two agents of one name apart", () => {
    const other = distinct({ token: "@HQ", address: "mention:agent/2" }, [{ token: "@HQ", address: "mention:agent/1" }]);
    expect(other.token).toBe("@HQ (2)");
    expect(withLinks("@HQ (2) and @HQ", [{ token: "@HQ", address: "mention:agent/1" }, other])).toBe("[@HQ (2)](mention:agent/2) and [@HQ](mention:agent/1)");
  });
  it("has an address for what else a board holds", () => {
    for (const kind of ["group", "pipeline", "decision"] as const) {
      expect(itemAddress("b", kind, "x-1")).toBe(`https://rightplace.app/open#/resource/b?item=${kind}:x-1`);
      expect(placeOf(itemAddress("b", kind, "x-1"))).toEqual({ resourceId: "b", item: { kind, id: "x-1" } });
      expect(withoutLinks(`see [A name](${itemAddress("b", kind, "x-1")})`)).toEqual({ text: "see A name", mentions: [{ token: "A name", address: itemAddress("b", kind, "x-1") }] });
    }
    expect([placeOf(ticketAddress("b", "t")), placeOf(resourceAddress("b")), placeOf(`${resourceAddress("b")}?item=message:m`)]).toEqual([{ resourceId: "b", taskId: "t" }, { resourceId: "b" }, { resourceId: "b" }]);
  });
  it("cuts a long title", () => { expect(ticketToken("#1", "x".repeat(200)).length).toBe(83); });
});

describe("what is shown", () => {
  const look = (board: string, id: string) => (board !== "b" ? undefined : id === "t" ? { label: "TASK-7", title: "Now <b>", status: "in-progress" as const } : null);
  const show = (md: string) => { const el = document.createElement("div"); el.innerHTML = renderCommentMarkdown(md, look); return el.querySelector("p, div")!.firstElementChild!; };
  it("a group and a pipeline by their names of now, and a decision by the words it was named with", () => {
    const places = Object.assign((() => undefined) as typeof look, { place: (_: string, kind: string, id: string) => (kind === "decision" ? undefined : id === "x" ? "Now <b>" : null) });
    const draw = (md: string) => { const el = document.createElement("div"); el.innerHTML = renderCommentMarkdown(md, places); return el.querySelector("p")!.firstElementChild!; };
    const shown = (kind: "group" | "pipeline" | "decision", id: string) => { const el = draw(`[Old & <i>](${itemAddress("b", kind, id)})`); return [el.tagName, el.textContent, el.querySelector("i")?.getAttribute("data-kind")]; };
    expect([shown("group", "x"), shown("pipeline", "x"), shown("group", "gone"), shown("decision", "d")]).toEqual([
      ["A", "Now <b>", "group"], ["A", "Now <b>", "pipeline"], ["SPAN", "Old & <i>", undefined], ["A", "Old & <i>", "decision"],
    ]);
  });
  it("a ticket of the board as it is now, one that is gone, and one of another board", () => {
    const now = show(`[TASK-7 Old](${ticketAddress("b", "t")})`);
    expect([now.textContent, now.getAttribute("data-ticket"), now.querySelector("i")!.getAttribute("data-status")]).toEqual(["TASK-7 Now <b>", "t", "in-progress"]);
    const gone = show(`[TASK-8 Old](${ticketAddress("b", "x")})`);
    expect([gone.tagName, gone.textContent]).toEqual(["SPAN", "TASK-8 Old"]);
    const other = show(`[TASK-9 \\[a\\]](${ticketAddress("c", "x")})`);
    expect([other.tagName, other.textContent, other.hasAttribute("data-ticket")]).toEqual(["A", "TASK-9 [a]", false]);
    expect(show(`[Notes](${resourceAddress("n")})`).className).toBe("rp-mention");
  });
  it("a person is a name and no link, and nothing gets out of the attribute", () => {
    const who = show("[@Jay](mention:user/jay)");
    expect([who.tagName, who.textContent, who.getAttribute("data-mention")]).toEqual(["SPAN", "@Jay", "user/jay"]);
    const el = document.createElement("div");
    el.innerHTML = renderCommentMarkdown('[@x](mention:user/a"onmouseover="b) [y](https://rightplace.app/open#/resource/a"onclick="b) [z](mention:other/1)', look);
    expect([el.querySelector("[onmouseover],[onclick]"), el.textContent!.includes("mention:other/1")]).toEqual([null, true]);
  });
});
