// Ticket numbers: how a ticket reads and which searches find it.
import { describe, expect, it } from "vitest";
import { matchesTicket, ticketLabel } from "../../page/lib/ticketNumber";

describe("ticket numbers", () => {
  it("reads PREFIX-n, or #n without a prefix", () => {
    expect(ticketLabel("TASK", 12)).toBe("TASK-12");
    expect(ticketLabel(undefined, 12)).toBe("#12");
    expect(ticketLabel("TASK", undefined)).toBeNull();
  });
  it("finds a ticket by its reference or an old number it gave up after sync", () => {
    const task = { number: 12, numberAliases: [7] };
    for (const q of ["TASK-12", "task-12", "#12", "12", " 12 ", "7", "TASK-7"]) expect(matchesTicket(task, q, "TASK")).toBe(true);
    for (const q of ["TASK-1", "OTHER-12", "12a", "fix 12", ""]) expect(matchesTicket(task, q, "TASK")).toBe(false);
    expect(matchesTicket(task, "#12", undefined)).toBe(true);
    expect(matchesTicket({}, "12", "TASK")).toBe(false);
  });
});
