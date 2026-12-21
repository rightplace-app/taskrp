// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { CollisionDetection } from "@dnd-kit/core";
import { insidePage } from "../../page/compat/pageDrag";

type Args = Parameters<CollisionDetection>[0];
const at = (x: number, y: number) => ({ pointerCoordinates: { x, y } }) as Args;

describe("insidePage", () => {
  it("asks the page's own rule inside the page and finds nothing outside it", () => {
    const hit = [{ id: "row" }];
    const detect = vi.fn(() => hit);
    const rule = insidePage(detect);
    expect(rule(at(10, 10))).toBe(hit);
    expect(rule(at(-5, 10))).toEqual([]);
    expect(rule(at(window.innerWidth + 5, 10))).toEqual([]);
    expect(rule(at(10, window.innerHeight + 5))).toEqual([]);
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it("leaves a drag without a pointer (keyboard) to the page's own rule", () => {
    const detect = vi.fn(() => []);
    insidePage(detect)({ pointerCoordinates: null } as Args);
    expect(detect).toHaveBeenCalledTimes(1);
  });
});
