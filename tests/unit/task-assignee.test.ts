import { describe, expect, it } from "vitest";
import { assigneesOf } from "../../page/pages/stages/AssigneePicker";
import { actorLabel } from "../../page/lib/taskActivity";
import type { Task } from "../../page/compat/stageAtoms";

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id, title: id, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 0, updatedAt: 0, children: [], ...extra,
});

describe("assignees and actors", () => {
  it("lists each assignee of the board once, people before agents, subtasks included", () => {
    const claude = { kind: "agent" as const, id: "claude-code", name: "Claude Code" };
    const ryan = { kind: "user" as const, id: "acc-1", name: "Ryan" };
    const tasks = [task("a", { assignee: claude, children: [task("b", { assignee: ryan }), task("c", { assignee: claude })] }), task("d")];
    expect(assigneesOf(tasks)).toEqual([ryan, claude]);
  });

  it("shows the actor's name, and says when an agent drove the app", () => {
    expect(actorLabel({ author: "You" })).toBe("You");
    expect(actorLabel({ author: "Agent", actor: { kind: "agent", name: "Claude Code", via: "cli" } })).toBe("Claude Code");
    expect(actorLabel({ author: "Agent", actor: { kind: "agent", name: "Claude Code", via: "ui" } })).toBe("Claude Code (through the app)");
  });
});
