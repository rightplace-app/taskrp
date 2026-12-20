// @vitest-environment jsdom
// The header's view switcher: the current view shows its name, the others are icon buttons named by
// aria-label; the current view is pressed and a click switches.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { List, Table2 } from "lucide-react";
import { ViewModeSwitcher } from "../../page/table/ViewModeSwitcher";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ViewModeSwitcher", () => {
  it("shows the current view's icon and name, the others as icons named by aria-label, and switches on click", async () => {
    const onChange = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    await act(async () => createRoot(host).render(createElement(ViewModeSwitcher<"table" | "list">, {
      options: [{ mode: "table", label: "Table", Icon: Table2 }, { mode: "list", label: "List", Icon: List }],
      value: "table",
      onChange,
    })));
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Table", "List"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(buttons.map((b) => b.textContent)).toEqual(["Table", ""]);
    expect(buttons.some((b) => b.hasAttribute("title"))).toBe(false);
    await act(async () => { buttons[1].click(); });
    expect(onChange).toHaveBeenCalledWith("list");
  });
});
