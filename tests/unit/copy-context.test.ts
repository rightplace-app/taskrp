import { describe, expect, it } from "vitest";
import { contextLine, contextText, groupContext, taskContext } from "../../page/compat/copyContext";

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

  it("copies a line that fits in a sentence, or the facts when there is no rpid", () => {
    expect(contextLine("Fix tabs", "rpid:k3f9x2a7")).toBe("“Fix tabs” (rpid:k3f9x2a7, read it with `rprp context rpid:k3f9x2a7`)");
    const untitled = taskContext(board, { id: "t1", title: "  " });
    expect(untitled.title).toBe("Untitled");
    expect(contextText(untitled)).toContain("t1");
    expect(taskContext(board, { id: "t1", title: "x".repeat(500) }).title).toHaveLength(100);
  });
});
