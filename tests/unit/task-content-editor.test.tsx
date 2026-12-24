// @vitest-environment jsdom
// Details opens a task's content in the kit's Live Markdown editor: an older HTML content opens as
// Markdown, and nothing is saved until the user edits.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import * as kit from "@rightplace/markdown-editor";

vi.mock("../../page/compat/appletCtx.js", () => ({ useAppletCtx: () => ({ resourceId: "r", sdk: {} }) }));
import { imagePaths, TaskContentEditor } from "../../page/pages/stages/TaskContentEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no layout observers; the editor only needs them to exist.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

describe("TaskContentEditor", () => {
  it("opens old HTML content as Markdown without saving it", async () => {
    const onChange = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const props = {
      kit: kit as never, taskId: "t1", stateId: "s", onChange, onImage: async () => null,
      fileUrl: async (path: string) => `asset://${path}`, rememberImage: () => {}, unresolveImageSrc: (src: string) => src,
      fallback: createElement("div", { className: "old-editor" }),
    };
    await act(async () => { root.render(createElement(TaskContentEditor, { ...props, content: "<p>원문 <strong>굵게</strong></p>\n\n## State\nDone." })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    const text = host.querySelector(".cm-content")?.textContent ?? "";
    expect(text).toContain("원문");
    expect(text).toContain("굵게");
    expect(text).toContain("State");
    expect(text).not.toContain("<p>");
    expect(host.querySelector(".old-editor")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    // Read-only: the text opens, the tools are marked to be hidden.
    await act(async () => { root.render(createElement(TaskContentEditor, { ...props, readOnly: true, content: "x" })); });
    expect(host.querySelector(".comp-task-content-editor--read-only .comp-docs-live-toolbar")).not.toBeNull();
    // Without the Live editor (older Core UI) the previous editor shows.
    await act(async () => { root.render(createElement(TaskContentEditor, { ...props, kit: null, content: "x" })); });
    expect(host.querySelector(".old-editor")).not.toBeNull();
  });

  it("finds the board images a content shows", () => {
    expect(imagePaths('![a](files/a.png) and <img src="files/b.png"> and [doc](files/c.pdf)')).toEqual(["files/a.png", "files/b.png"]);
  });
});
