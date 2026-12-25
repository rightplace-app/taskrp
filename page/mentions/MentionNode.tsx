// A mention in the text of a ticket: one inline piece, stored as the same link as everywhere (`<a href="mention:agent/…">@Name</a>`).
import { useEffect, useRef, useState, type RefObject } from "react";
import { Node, NodeViewWrapper, ReactNodeViewRenderer, type Editor, type NodeViewProps } from "@tiptap/react";
import { MentionMenu, type MenuKeys } from "./MentionMenu";
import { useTicketLook } from "./mentionBoard";
import { headOf, isMention, placeOf, triggerIn, type Mention, type Trigger } from "./mentionText";
import "./mentions.css";

function View({ node }: NodeViewProps) {
  const { address, label } = node.attrs as { address: string; label: string };
  const look = useTicketLook();
  const place = placeOf(address);
  const now = place?.taskId === undefined ? undefined : look?.(place.resourceId, place.taskId);
  if (now === null) return <NodeViewWrapper as="span" className="rp-mention rp-mention--gone">{label}</NodeViewWrapper>;
  if (!place) return <NodeViewWrapper as="span" className="rp-mention">{label}</NodeViewWrapper>;
  if (place.item) {
    const title = look?.place?.(place.resourceId, place.item.kind, place.item.id);
    if (title === null) return <NodeViewWrapper as="span" className="rp-mention rp-mention--gone">{label}</NodeViewWrapper>;
    const [head, rest] = headOf({ label: null, title: title ?? label });
    return (
      <NodeViewWrapper as="a" className="rp-mention" href={address}>
        <span className="rp-mention__head"><i className="rp-mention__kind" data-kind={place.item.kind} />{head}</span>{rest}
      </NodeViewWrapper>
    );
  }
  if (!now) return <NodeViewWrapper as="a" className="rp-mention" href={address}>{label}</NodeViewWrapper>;
  const [head, rest] = headOf(now);
  return (
    <NodeViewWrapper as="a" className="rp-mention" href={address} data-ticket={place.taskId}>
      <span className="rp-mention__head"><i className="rp-mention__status" data-status={now.status} />{head}</span>{rest}
    </NodeViewWrapper>
  );
}

export const MentionNode = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return {
      address: { default: "", parseHTML: (el) => el.getAttribute("href") ?? "", renderHTML: () => ({}) },
      label: { default: "", parseHTML: (el) => el.textContent ?? "", renderHTML: () => ({}) },
    };
  },
  parseHTML() {
    // Before the rule of ordinary links.
    return [{ tag: "a[href]", priority: 100, getAttrs: (el) => { const address = (el as HTMLElement).getAttribute("href") ?? ""; return isMention(address) || placeOf(address) ? {} : false; } }];
  },
  renderHTML({ node }) { return ["a", { href: node.attrs.address as string }, node.attrs.label as string]; },
  renderText({ node }) { return node.attrs.label as string; },
  addNodeView() { return ReactNodeViewRenderer(View); },
});

/** The menu over a ticket's text. `keys`: the editor asks it first. */
export function EditorMentions({ editor, keys }: { editor: Editor; keys: RefObject<MenuKeys | null> }) {
  const [state, setState] = useState<{ trigger: Trigger; from: number; to: number; at: { left: number; top: number; bottom: number } } | null>(null);
  /** Closed with Escape: this one stays text. */
  const left = useRef<number | null>(null);
  useEffect(() => {
    const look = () => {
      const { $from, empty } = editor.state.selection;
      const text = $from.parent.isTextblock && !$from.parent.type.spec.code ? $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc") : "";
      const trigger = empty && editor.isFocused && editor.isEditable ? triggerIn(text) : null;
      const from = trigger ? $from.start() + trigger.from : -1;
      if (left.current !== null && from !== left.current) left.current = null;
      if (!trigger || from === left.current) return setState(null);
      const { left: x, top, bottom } = editor.view.coordsAtPos(from);
      setState({ trigger, from, to: $from.pos, at: { left: x, top, bottom } });
    };
    const close = () => setState(null);
    editor.on("transaction", look);
    editor.on("blur", close);
    return () => { editor.off("transaction", look); editor.off("blur", close); };
  }, [editor]);
  if (!state) return null;
  const pick = ({ token, address }: Mention) => {
    editor.chain().focus().insertContentAt({ from: state.from, to: state.to }, [{ type: "mention", attrs: { address, label: token } }, { type: "text", text: " " }]).run();
    setState(null);
  };
  return <MentionMenu trigger={state.trigger} at={state.at} keys={keys} onPick={pick} onClose={() => { left.current = state.from; setState(null); }} />;
}
