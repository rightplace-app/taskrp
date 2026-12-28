import { expect, it } from "vitest";
import { assigneeChoices } from "../../page/pages/stages/AssigneePicker";
import type { Contact } from "../../page/messages/messagesApi";

const agent = (id: string, name: string, reach: Contact["reach"]): Contact => ({ kind: "agent", name, reach, agent: { product: "claude-code", connectionId: id } });
const mina = { kind: "user" as const, id: "a1", name: "Mina" }, joon = { kind: "user" as const, id: "a2", name: "Joon" };
const old = { kind: "agent" as const, id: "claude-code", name: "Claude Code" };
const agents = [agent("c1", "Builder", "contact"), agent("c2", "Writer", "none"), agent("c3", "Away", null)];
const choices = (words: string, more: Partial<Parameters<typeof assigneeChoices>[0]> = {}) =>
  assigneeChoices({ people: [mina, joon], agents, known: [old, joon], me: mina, words, nameOf: (one) => one.name, ...more }).map((group) => [group.title, ...group.items.map((item) => item.label)]);

it("offers the people, the agents that are connected, and who the tickets name beside them", () => {
  expect(choices("")).toEqual([["People", "Joon"], ["Agents", "Builder"], ["On this board", "Claude Code"]]);
});

it("words find an agent that is not connected, and nobody twice", () => {
  expect(choices("writ")).toEqual([["Agents", "Writer"]]);
  expect(choices("joon")).toEqual([["People", "Joon"]]);
  expect(choices("nobody")).toEqual([]);
});

it("an agent is assigned by its connection, and the known programs stand in where none is connected", () => {
  const [first] = assigneeChoices({ people: [], agents, known: [], me: null, words: "builder", nameOf: (one) => one.name });
  expect(first.items[0]).toMatchObject({ assignee: { kind: "agent", id: "c1", name: "Builder" }, hint: "Gets it at its next step" });
  expect(choices("", { agents: [], known: [] })).toEqual([["People", "Joon"], ["Agents", "Claude Code", "Codex"]]);
});
