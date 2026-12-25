// Mentions as text (docs/mentions-design.md). Stored they are ordinary links, in markdown and in a ticket's HTML; a plain text
// field shows only the words, and remembers what they stand for.

/** What stands in a text field, and the address it becomes: "@Release work" → "mention:agent/<connection>". */
export interface Mention { token: string; address: string }

const OPEN = "https://rightplace.app/open#/resource/";
/** Characters of a ticket's title that go into the text. */
const TITLE_MAX = 80;

export const ticketAddress = (board: string, id: string) => `${OPEN}${board}?item=task:${id}`;
/** What else of a board can be named beside its tickets. */
export type PlaceKind = "group" | "pipeline" | "decision";
export const itemAddress = (board: string, kind: PlaceKind, id: string) => `${OPEN}${board}?item=${kind}:${id}`;
export const messageAddress = (board: string, id: string) => `${OPEN}${board}?item=message:${id}`;
export const resourceAddress = (id: string) => `${OPEN}${id}`;
export const personAddress = (accountId: string) => `mention:user/${accountId}`;
export const agentAddress = (connectionId: string) => `mention:agent/${connectionId}`;

/** Where an address of RightPlace leads; null for any other. */
export function placeOf(address: string): { resourceId: string; taskId?: string; item?: { kind: PlaceKind; id: string } } | null {
  const found = /^https:\/\/rightplace\.app\/open#\/resource\/([^/?#&]+)(?:\?item=(task|group|pipeline|decision):([^&#]+))?/.exec(address);
  if (!found) return null;
  const [, resourceId, kind, id] = found;
  return { resourceId, ...(!kind ? {} : kind === "task" ? { taskId: id } : { item: { kind: kind as PlaceKind, id } }) };
}
export const isMention = (address: string) => /^mention:(agent|user)\/./.test(address);

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** The words that stand for a group, a pipeline or a decision. */
export function titleToken(title: string): string {
  const whole = oneLine(title) || "Untitled";
  return whole.length > TITLE_MAX ? `${whole.slice(0, TITLE_MAX - 1).trimEnd()}…` : whole;
}
export const ticketToken = (label: string | null, title: string): string => [label, titleToken(title)].filter(Boolean).join(" ");

/** A ticket's first word, which its status mark stays with at the end of a line, and the rest. */
export function headOf({ label, title }: { label: string | null; title: string }): [string, string] {
  const text = [label, title].filter(Boolean).join(" ");
  const end = text.indexOf(" ");
  return end < 0 ? [text, ""] : [text.slice(0, end), text.slice(end)];
}

/** `mention` as it can be put in beside `known`: two agents with one name do not become one. */
export function distinct(mention: Mention, known: readonly Mention[]): Mention {
  for (let n = 1; ; n++) {
    const token = n === 1 ? mention.token : `${mention.token} (${n})`;
    const same = known.find((one) => one.token === token);
    if (!same || same.address === mention.address) return { token, address: mention.address };
  }
}

const quoted = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Finds the words of `mentions` in a text, the longest first. */
export function finder(mentions: readonly Mention[]): RegExp | null {
  const tokens = [...new Set(mentions.map((one) => one.token))].sort((a, b) => b.length - a.length);
  return tokens.length > 0 ? new RegExp(tokens.map(quoted).join("|"), "g") : null;
}

const escaped = (label: string) => label.replace(/[\\[\]]/g, "\\$&");
export const unescaped = (label: string) => label.replace(/\\([\\[\]])/g, "$1");

/** The text of a field as it is stored. */
export function withLinks(text: string, mentions: readonly Mention[]): string {
  const find = finder(mentions);
  if (!find) return text;
  const address = new Map(mentions.map((one) => [one.token, one.address]));
  return text.replace(find, (token) => `[${escaped(token)}](${address.get(token)})`);
}

/** A stored text as a field shows it. */
export function withoutLinks(markdown: string): { text: string; mentions: Mention[] } {
  const mentions: Mention[] = [];
  const text = markdown.replace(/\[((?:\\[\\[\]]|[^\]\\])+)\]\(([^)\s]+)\)/g, (link, label: string, address: string) => {
    if (!isMention(address) && !placeOf(address)) return link;
    const mention = distinct({ token: unescaped(label), address }, mentions);
    if (!mentions.some((one) => one.token === mention.token)) mentions.push(mention);
    return mention.token;
  });
  return { text, mentions };
}

export interface Trigger { sign: "@" | "/"; query: string; from: number }
/** The "@" or "/" that is being typed at the end of `before` (what stands before the caret), at the start of a word only: not in an
 *  address, a path or "and/or". */
export function triggerIn(before: string, mentions: readonly Mention[] = []): Trigger | null {
  const found = /(?:^|[\s([{"'“‘「])([@/])((?:[^\s@/][^\n@/]{0,60})?)$/u.exec(before);
  if (!found) return null;
  const from = before.length - found[2].length - 1;
  const rest = before.slice(from);
  // One that is complete already, and what was written after it.
  if (mentions.some((one) => rest.startsWith(one.token)) || /\s\s/.test(rest)) return null;
  return { sign: found[1] as Trigger["sign"], query: found[2], from };
}
