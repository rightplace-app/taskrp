import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../../page/decisions/decisions.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("decisions.css", () => {
  // In WebKit a container query around the cards makes the list jump up on every key typed near its
  // end (owner, 2026-12-22; measured in a WKWebView). The narrow layout is a class instead.
  it("uses no container query", () => {
    expect(css).not.toMatch(/@container|container-type|container\s*:/);
    expect(css).toContain(".comp-task-decisions--narrow");
  });
});
