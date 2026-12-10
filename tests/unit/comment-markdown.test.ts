// @vitest-environment jsdom
// Task comments render a small markdown subset as HTML (security audit A-05).
import { describe, expect, it } from "vitest";
import { renderCommentMarkdown } from "../../page/lib/commentMarkdown";

function render(md: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = renderCommentMarkdown(md);
  return el;
}

describe("renderCommentMarkdown", () => {
  it("keeps bold, italic, code, links and line breaks", () => {
    const el = render("**b** *i* `c`\n[site](https://example.com/a)");
    expect(el.querySelector("strong")?.textContent).toBe("b");
    expect(el.querySelector("em")?.textContent).toBe("i");
    expect(el.querySelector("code")?.textContent).toBe("c");
    expect(el.querySelector("br")).not.toBeNull();
    const a = el.querySelector("a");
    expect(a?.getAttribute("href")).toBe("https://example.com/a");
    expect(a?.textContent).toBe("site");
  });

  it("cannot break out of the link attribute", () => {
    const el = render('[x](https://a.example/"onmouseover="alert(1))');
    const a = el.querySelector("a");
    expect(a?.getAttributeNames().sort()).toEqual(["class", "href", "rel", "target"]);
  });

  it("shows markup as text", () => {
    const el = render('<img src=x onerror="alert(1)">');
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toBe('<img src=x onerror="alert(1)">');
  });

  it("does not link non-web addresses", () => {
    expect(render("[x](javascript:alert(1))").querySelector("a")).toBeNull();
  });
});
