// @vitest-environment jsdom
// An HTML report is untrusted: what goes into its frame runs no script of the report's and asks for
// nothing, by its own policy and by what is taken out of it.
import { expect, it } from "vitest";
import { isWebAddress, reportDocument, type ReportTheme } from "../../page/messages/messageHtml";

const theme: ReportTheme = { dark: true, foreground: "#eee", background: "#111", muted: "#999", border: "#333", accent: "#6af", fontFamily: "Inter", fontSize: "13px" };
const made = (html: string) => {
  const { html: text, paper } = reportDocument(html, theme);
  return { text, paper, doc: new DOMParser().parseFromString(text, "text/html") };
};

it("carries one script, its own, under a policy that comes first and refuses every request", () => {
  const { text, doc } = made('<html><head><script>alert(1)</script></head><body onload="alert(2)"><p>Hi</p><script src="https://evil.example/x.js"></script></body></html>');
  const [charset, policy] = doc.head.children;
  expect(charset.getAttribute("charset")).toBe("utf-8");
  expect(policy.getAttribute("http-equiv")).toBe("Content-Security-Policy");
  const nonce = /script-src 'nonce-([0-9a-f]{32})'/.exec(policy.getAttribute("content")!)![1];
  expect(policy.getAttribute("content")).toBe(`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'`);
  const scripts = [...doc.querySelectorAll("script")];
  expect(scripts.map((s) => s.getAttribute("nonce"))).toEqual([nonce]);
  expect(text).not.toContain("alert");
  expect(text).not.toContain("evil.example");
  // Made for one showing.
  expect(made("<p>Hi</p>").text).not.toContain(nonce);
});

it("takes out what is active or remote and keeps the document", () => {
  const { doc } = made(`
    <head><title>T</title><base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example"><link rel="stylesheet" href="https://evil.example/a.css"><style>h2{margin:0}</style></head>
    <h2 id="part" onclick="alert(1)">Part</h2>
    <img alt="remote" src="https://evil.example/p.png" srcset="https://evil.example/2.png 2x"><img alt="own" src="data:image/png;base64,AA==">
    <a href="https://ok.example/x" target="_top" ping="https://evil.example">web</a><a href="javascript:alert(1)">bad</a><a href="#part">jump</a><a href="/local">local</a>
    <iframe srcdoc="<script>1</script>"></iframe><svg><a xlink:href="javascript:alert(1)"><circle r="4"/></a></svg><table><tr><td>cell</td></tr></table>`);
  expect(doc.querySelectorAll("iframe,base,link,title,meta[http-equiv=refresh]").length).toBe(0);
  expect([...doc.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual([null, "data:image/png;base64,AA=="]);
  expect([...doc.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? a.getAttribute("xlink:href"))).toEqual(["https://ok.example/x", null, "#part", null, null]);
  const names = [...doc.body.querySelectorAll("*")].flatMap((el) => el.getAttributeNames());
  expect(names.filter((n) => n.startsWith("on") || ["target", "ping", "srcset", "srcdoc"].includes(n))).toEqual([]);
  expect(doc.querySelector("h2")!.id).toBe("part");
  expect([...doc.querySelectorAll("style")].at(-1)!.textContent).toBe("h2{margin:0}");
  expect(doc.querySelector("td")!.textContent).toBe("cell");
});

it("follows the theme until the report brings colours of its own", () => {
  const variables = (html: string) => /:root\{([^}]*)\}/.exec(made(html).text)![1];
  expect(variables("<p>Hi</p>")).toContain("--report-background:#111");
  expect(variables("<p>Hi</p>")).toContain("color-scheme:dark");
  const themed = ['<p style="color: var(--report-muted)">Hi</p>', "<style>p{background:transparent;border-color:red}</style>", '<p style="color:inherit!important">Hi</p>', "<p>the color: red</p>"];
  expect(themed.map((html) => made(html).paper)).toEqual([false, false, false, false]);
  const own = ['<p style="color:#111">Hi</p>', "<style>body { background: white }</style>", "<style>p{margin:0;background-color:#eee}</style>", '<table bgcolor="#fff"></table>'];
  expect(own.map((html) => made(html).paper)).toEqual([true, true, true, true]);
  expect(variables(own[0])).toContain("--report-background:#ffffff");
  expect(variables(own[0])).toContain("color-scheme:light");
});

it("opens web and mail addresses only", () => {
  expect(["https://a.b", "http://a.b", "mailto:a@b.c"].every(isWebAddress)).toBe(true);
  expect(["javascript:1", "file:///etc", "rightplace://app/x", "/x", "data:text/html,x"].some(isWebAddress)).toBe(false);
});
