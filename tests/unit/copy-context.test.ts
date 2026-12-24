import { describe, expect, it } from "vitest";
import { contextLine, contextText, groupContext, messagesContext, taskContext } from "../../page/compat/copyContext";

const board = { resourceId: "r1", projectId: "p1" };

describe("copy context", () => {
  it("asks for the same rpid for the same task, also after a rename", () => {
    const before = taskContext(board, { id: "t1", title: "Fix tabs" });
    const after = taskContext(board, { id: "t1", title: "Fix the tabs" });
    expect(before.reuse).toBe(true);
    // Core matches on kind, text and references without labels.
    expect(after.kind).toBe(before.kind);
    expect(after.text).toBe(before.text);
    const targets = (c: typeof before) => c.refs.map(({ label: _label, ...ref }) => ref);
    expect(targets(after)).toEqual(targets(before));
    expect(taskContext(board, { id: "t2", title: "Fix tabs" }).text).not.toBe(before.text);
  });

  it("tells the agent how to read a group, the built-in one included", () => {
    expect(groupContext(board, { id: "g1", title: "HQ" }).text).toContain("maps to g1");
    expect(groupContext(board, { id: "tasks", title: "Tasks" }).text).toContain("no entry in `assignment`");
    expect(groupContext(board, { id: "g1", title: "HQ" }).kind).toBe("task.group");
  });

  it("hands over one thread of messages or many, within what one context may hold", () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, title: `Report ${i}` }));
    const one = messagesContext(board, many.slice(0, 1));
    expect([one.kind, one.title, one.refs.map((r) => r.id)]).toEqual(["task.message", "Report 0", [many[0].id, "r1"]]);
    const all = messagesContext(board, many);
    expect(all.title).toBe("300 messages");
    // Core: at most 50 references and 16 KiB of text.
    expect([all.refs.length, all.refs.at(-1)!.id, all.refs[48].label]).toEqual([50, "r1", "Report 48"]);
    expect(all.text.length).toBeLessThan(16 * 1024);
    for (const { id } of many) expect(all.text).toContain(id);
  });

  it("copies a line that fits in a sentence, or the facts when there is no rpid", () => {
    expect(contextLine("Fix tabs", "rpid:k3f9x2a7")).toBe("“Fix tabs” (rpid:k3f9x2a7, read it with `rprp context rpid:k3f9x2a7`)");
    const untitled = taskContext(board, { id: "t1", title: "  " });
    expect(untitled.title).toBe("Untitled");
    expect(contextText(untitled)).toContain("t1");
    expect(taskContext(board, { id: "t1", title: "x".repeat(500) }).title).toHaveLength(100);
  });
});
