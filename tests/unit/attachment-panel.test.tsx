// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const answers: Record<string, (params: Record<string, unknown>) => unknown> = {};
const calls: string[] = [];
const ctx = {
  resourceId: "board",
  methods: new Proxy({}, { get: (_, name: string) => async (params: Record<string, unknown>) => { const verb = name.split(".").pop()!; calls.push(verb); return answers[verb]?.(params); } }),
};
vi.mock("../../page/compat/appletCtx.js", () => ({ useAppletCtx: () => ctx }));
vi.mock("../../page/lib/boardChanges", () => ({ useBoardChanges: () => {} }));
vi.mock("../../page/compat/useBoundStageApi", () => ({ useBoundStageApi: () => ({}) }));
vi.mock("../../page/host.js", () => ({ openStageFile: vi.fn(), stageFileUrl: vi.fn(async () => "blob:x") }));
vi.mock("../../page/lib/readOnly", () => ({ useReadOnly: () => false }));

import AttachmentPanel from "../../page/pages/stages/AttachmentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
URL.revokeObjectURL ??= () => {};
const file = (hash: string, state?: string) => ({ hash, name: `${hash}.pdf`, ext: "pdf", mime: "application/pdf", size: 2048, relPath: `files/att-${hash}.pdf`, addedAt: 1, state });
let root: Root, host: HTMLElement;
const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
async function show(files: unknown[]) {
  answers.listAttachments = () => files;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root.render(createElement(AttachmentPanel, { taskId: "t", projectId: "p", stageId: "s" })); });
  await settle();
}
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

beforeEach(() => { vi.useFakeTimers(); calls.length = 0; host?.remove(); });

describe("a ticket's files", () => {
  it("says no number until the files are read", async () => {
    let done: (files: unknown[]) => void = () => {};
    answers.listAttachments = () => new Promise((resolve) => { done = resolve; });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => { root.render(createElement(AttachmentPanel, { taskId: "t", projectId: "p", stageId: "s" })); });
    expect(host.textContent).not.toMatch(/\d+ files?/);
    expect(host.querySelector("[aria-label='Loading the files']")).toBeTruthy();
    await act(async () => { done([file("a", "here")]); });
    await settle();
    expect(host.textContent).toContain("1 file");
  });

  it("one that is here, also by a backend that does not say, has nothing to download", async () => {
    await show([file("a", "here"), file("b")]);
    expect(button("Download")).toBeUndefined();
    expect(host.querySelectorAll("[title='Open']")).toHaveLength(2);
  });

  it("one that is still to be stored says that it waits, and nothing is fetched by itself", async () => {
    await show([file("a", "waiting"), file("b", "remote")]);
    expect(host.textContent).toContain("Waiting for a computer that has this file");
    await settle(10_000);
    expect(calls).not.toContain("getAttachmentFile");
  });

  it("a press downloads it, with its progress, until it is here", async () => {
    await show([file("a", "remote")]);
    let turn = 0;
    answers.getAttachmentFile = () => [{ state: "coming", path: null, bytesDone: 512, bytesTotal: 2048 }, { state: "here", path: "x" }][turn++];
    await act(async () => { button("Download")!.click(); });
    await settle();
    expect(host.textContent).toContain("Downloading 25%");
    expect(button("Download")).toBeUndefined();
    answers.listAttachments = () => [file("a", "here")];
    await settle(2_000);
    expect(host.textContent).not.toContain("Downloading");
    expect(host.querySelector("[title='Open']")).toBeTruthy();
    await settle(20_000);
    expect(turn).toBe(2);
  });

  it("an image of another computer shows small at once, and its original only when it is enlarged", async () => {
    const { stageFileUrl } = await import("../../page/host.js") as unknown as { stageFileUrl: ReturnType<typeof vi.fn> };
    const picture = { ...file("a", "remote"), name: "a.png", mime: "image/png", relPath: "files/a.png", picture: "data:image/jpeg;base64,xx", width: 1600, height: 900 };
    stageFileUrl.mockClear();
    stageFileUrl.mockRejectedValueOnce(new Error("not here"));
    await show([picture]);
    expect(host.querySelector<HTMLImageElement>(".comp-task-attachments__thumb img")!.src).toBe(picture.picture);
    expect([stageFileUrl.mock.calls.length, calls.includes("getAttachmentFile")]).toEqual([0, false]);
    answers.getAttachmentFile = () => ({ state: "here", path: "x" });
    await act(async () => { host.querySelector<HTMLElement>("[aria-label='Enlarge a.png']")!.click(); });
    await settle();
    expect(document.querySelector<HTMLImageElement>(".comp-task-large-image__img")!.src).toBe("blob:x");
    await act(async () => { root.unmount(); });
  });

  it("an HTML file opens in RightPlace's browser, and says so", async () => {
    const openAppletTool = vi.fn(async () => {});
    Object.assign(ctx, { sdk: { workspaces: { openAppletTool }, fileUrls: { base: async () => ({ baseUrl: "x", folder: "/board" }) }, localFiles: { pageAddress: async (path: string) => ({ url: `http://127.0.0.1/file/t${path}` }) } } });
    const page = { ...file("a", "here"), name: "mockup.html", relPath: "files/att-a.html" };
    try {
      await show([page, file("b", "here")]);
      expect([...host.querySelectorAll(".comp-task-attachments__sub")].map((one) => one.textContent)).toEqual(["2.0 KB · Opens in the browser", "2.0 KB"]);
      await act(async () => { host.querySelector<HTMLElement>("[aria-label='Open mockup.html in the browser']")!.click(); });
      await settle();
      expect(openAppletTool).toHaveBeenCalledWith({ appletId: "@rightplace/browser", seed: { url: "http://127.0.0.1/file/t/board/files/att-a.html" } });
    } finally { Reflect.deleteProperty(ctx, "sdk"); }
  });

  it("a failure says why, and can be tried again", async () => {
    await show([file("a", "remote")]);
    answers.getAttachmentFile = () => ({ state: "failed", path: null, reason: "Sync is off for this board on this computer." });
    await act(async () => { button("Download")!.click(); });
    await settle();
    expect(host.textContent).toContain("Sync is off for this board");
    expect(button("Download")).toBeTruthy();
  });
});
