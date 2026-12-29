// A message's HTML made ready for its frame (docs/messages-design.md section 7). It is untrusted:
//   1. parsed inertly (DOMParser runs and loads nothing) and stripped of everything active;
//   2. written into a frame of an opaque origin, under a policy of its own that refuses every request
//      and every script but the lines below, which carry a nonce made for this one showing.
// Those lines tell the page which link was clicked, take the theme, and mark what is found in the text (messageFind.ts). Nothing here may be put into
// the page's own document.

/** Marks the messages between the page and the lines in the frame. */
export const FRAME = "rp-task-message";
/** The most height a message is given in the thread; beyond, it scrolls in its frame. */
export const MOST_PX = 20_000;

const ACTIVE = "script,noscript,base,meta,link,title,iframe,frame,frameset,object,embed,applet,template,portal,audio,video,source,track";
/** Attributes that name an address, or a document of their own. */
const ADDRESSES = new Set(["href", "xlink:href", "src", "srcset", "srcdoc", "poster", "background", "action", "formaction", "data"]);
const PICTURE = /^data:image\//i;
/** What a link of a report may open. */
export const isWebAddress = (href: string) => /^(https?:\/\/|mailto:)/i.test(href);

export interface ReportTheme {
  dark: boolean;
  foreground: string;
  background: string;
  muted: string;
  border: string;
  accent: string;
  fontFamily: string;
  fontSize: string;
}

/** For a report that brings its own colours: they were chosen for a white page. */
const PAPER: Omit<ReportTheme, "fontFamily" | "fontSize"> = { dark: false, foreground: "#1f2328", background: "#ffffff", muted: "#59636e", border: "#d1d9e0", accent: "#0969da" };

/** The theme as the page's own `element` has it. */
export function themeOf(element: Element): ReportTheme {
  const style = getComputedStyle(element);
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    dark: element.ownerDocument.documentElement.classList.contains("dark"),
    foreground: token("--foreground", PAPER.foreground),
    background: token("--background", PAPER.background),
    muted: token("--muted-foreground", PAPER.muted),
    border: token("--border", PAPER.border),
    accent: token("--primary", PAPER.accent),
    fontFamily: style.fontFamily || "system-ui, sans-serif",
    fontSize: style.fontSize || "13px",
  };
}

/** The theme as the variables a report may use. */
export function themeVariables(theme: ReportTheme): Record<string, string> {
  return {
    "color-scheme": theme.dark ? "dark" : "light",
    "--report-foreground": theme.foreground,
    "--report-background": theme.background,
    "--report-muted": theme.muted,
    "--report-border": theme.border,
    "--report-accent": theme.accent,
    "--report-font": theme.fontFamily,
    "--report-size": theme.fontSize,
  };
}

const NO_COLOUR = /^(inherit|initial|unset|revert|transparent|none|currentcolor)$/i;
const COLOUR = /(?:^|[;{\s"'])(?:color|background(?:-color)?)\s*:\s*([^;}"']+)/gi;

/** Whether the parsed report sets a text or background colour that is not one of the theme's. */
function hasOwnColours(doc: Document): boolean {
  if (doc.querySelector("[bgcolor],[text],font[color]")) return true;
  const css = [...doc.querySelectorAll("style")].map((s) => s.textContent ?? "").concat([...doc.querySelectorAll("[style]")].map((e) => e.getAttribute("style") ?? "")).join(";");
  return [...css.matchAll(COLOUR)].some(([, value]) => {
    const colour = value.replace(/!important/i, "").trim();
    return !NO_COLOUR.test(colour) && !colour.includes("var(--report-");
  });
}

/** Takes everything active out of the inert `doc`. */
function strip(doc: Document): void {
  doc.querySelectorAll(ACTIVE).forEach((el) => el.remove());
  for (const el of doc.querySelectorAll("*")) {
    const link = el.localName === "a" || el.localName === "area";
    for (const { name, value } of [...el.attributes]) {
      const attr = name.toLowerCase();
      const at = value.trim();
      const allowed = !ADDRESSES.has(attr) || at.startsWith("#") || (link ? isWebAddress(at) : PICTURE.test(at));
      if (attr.startsWith("on") || attr === "target" || attr === "ping" || !allowed) el.removeAttribute(name);
    }
  }
}

// `:where` weighs nothing: any rule of the report wins over these.
const BASE = `
:where(html){background:var(--report-background);color:var(--report-foreground);font:var(--report-size)/1.6 var(--report-font);-webkit-font-smoothing:antialiased}
:where(body){box-sizing:border-box;margin:0;padding:var(--report-inset);overflow-wrap:anywhere}
:where(body>:first-child){margin-top:0}:where(body>:last-child){margin-bottom:0}
:where(h1){font-size:1.5em}:where(h2){font-size:1.25em}:where(h3,h4,h5,h6){font-size:1.05em}
:where(h1,h2,h3,h4,h5,h6){margin:1.4em 0 .5em;line-height:1.3}
:where(a){color:var(--report-accent)}
:where(img,svg){max-width:100%;height:auto}
:where(table){border-collapse:collapse;margin:.8em 0}
:where(th,td){border:1px solid var(--report-border);padding:4px 10px;text-align:left;vertical-align:top}
:where(pre,code,kbd,samp){font-family:inherit}:where(pre){white-space:pre-wrap}
:where(hr){border:0;border-top:1px solid var(--report-border)}
:where(blockquote){margin:.8em 0;padding-left:12px;border-left:3px solid var(--report-border);color:var(--report-muted)}
::highlight(rp-find){background-color:#ffe27a;color:#111}
::highlight(rp-find-similar){background-color:rgb(217 142 4/.18);text-decoration:underline 2px #d98e04}
::highlight(rp-find-now){background-color:#ff9f33;color:#111}`;

const LINES = `(function(){
var page=window.parent,FRAME="${FRAME}";
function open(e){
var a=e.target&&e.target.closest?e.target.closest("a,area"):null;
if(!a)return;
e.preventDefault();
var href=(a.getAttribute("href")||a.getAttribute("xlink:href")||"").trim();
if(href.charAt(0)!=="#"){page.postMessage({source:FRAME,type:"link",href:href},"*");return}
var id=href.slice(1);try{id=decodeURIComponent(id)}catch(_){}
var to=document.getElementById(id);
if(to||!id)page.postMessage({source:FRAME,type:"jump",top:to?to.getBoundingClientRect().top:0},"*");
}
// As high as its text, so that the thread scrolls as one. A page that grows with its frame is not followed for ever.
var told=0,times=0;
function size(){
var h=Math.ceil(document.documentElement.getBoundingClientRect().height);
if(h===told||(h>told&&++times>60))return;
told=h;page.postMessage({source:FRAME,type:"height",height:h},"*");
document.documentElement.style.overflowY=h>${MOST_PX}?"auto":"hidden";
}
new ResizeObserver(size).observe(document.documentElement);
// Marks what is found: places in the text of the whole document, as messageFind.ts counts them.
var now=null;
function find(marks){
var sets={},at=0,node,walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
now=null;
while((node=walk.nextNode())){
for(var i=0;i<marks.length;i++){
var from=Math.max(marks[i][0],at),to=Math.min(marks[i][1],at+node.length);
if(from>=to)continue;
var range=document.createRange();
range.setStart(node,from-at);range.setEnd(node,to-at);
(sets[marks[i][2]]=sets[marks[i][2]]||[]).push(range);
if(marks[i][2]==="rp-find-now"&&!now)now=range;
}
at+=node.length;
}
if(!window.CSS||!CSS.highlights||typeof Highlight==="undefined")return;
["rp-find","rp-find-similar","rp-find-now"].forEach(function(name){
if(!sets[name]){CSS.highlights.delete(name);return}
var made=new Highlight();
sets[name].forEach(function(range){made.add(range)});
made.priority=name==="rp-find-now"?2:name==="rp-find"?1:0;
CSS.highlights.set(name,made);
});
}
function place(){
var box=now&&now.getBoundingClientRect();
page.postMessage({source:FRAME,type:"place",top:box?box.top:null,bottom:box?box.bottom:null},"*");
}
document.addEventListener("click",open,true);
document.addEventListener("auxclick",open,true);
window.addEventListener("message",function(e){
var d=e.data;
if(e.source!==page||!d||d.source!==FRAME)return;
if(d.type==="find"){find(d.marks);return}
if(d.type==="place"){place();return}
if(d.type!=="theme")return;
for(var name in d.variables)document.documentElement.style.setProperty(name,d.variables[name]);
});
})();`;

const policy = (nonce: string) =>
  `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'`;

function newNonce(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface ReportDocument {
  html: string;
  /** It brings its own colours: a white page in both themes, so a change of theme is not passed on. */
  paper: boolean;
}

/** The whole document to write into the frame. */
export function reportDocument(source: string, theme: ReportTheme): ReportDocument {
  const doc = new DOMParser().parseFromString(source, "text/html");
  strip(doc);
  const paper = hasOwnColours(doc);
  const nonce = newNonce();
  const make = (tag: string, text: string, attributes: Record<string, string> = {}) => {
    const el = doc.createElement(tag);
    el.textContent = text;
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    return el;
  };
  // On its own white page the text keeps a distance from the edge.
  const variables = Object.entries({ ...themeVariables(paper ? { ...theme, ...PAPER } : theme), "--report-inset": paper ? "16px 20px" : "2px 0 4px" }).map(([name, value]) => `${name}:${value}`).join(";");
  // First in the head: the policy holds for everything after it.
  doc.head.prepend(
    make("meta", "", { charset: "utf-8" }),
    make("meta", "", { "http-equiv": "Content-Security-Policy", content: policy(nonce) }),
    make("style", `:root{${variables}}${BASE}`),
    make("script", LINES, { nonce }),
  );
  return { html: `<!doctype html>${doc.documentElement.outerHTML}`, paper };
}
