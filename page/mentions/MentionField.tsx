// A plain text field in which "@" and "/" name something. The words of a mention are marked behind the text; the stored text has
// links in their place (`withLinks`).
import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ComponentProps, type KeyboardEvent, type SyntheticEvent } from "react";
import { GrowingText } from "../messages/GrowingText";
import { MentionMenu, type MenuKeys } from "./MentionMenu";
import { distinct, finder, triggerIn, type Mention, type Trigger } from "./mentionText";
import "./mentions.css";

export interface MentionFieldProps extends Omit<ComponentProps<typeof GrowingText>, "value" | "onChange" | "ref"> {
  value: string;
  mentions: readonly Mention[];
  /** `added`: what was chosen from the menu just now. */
  onChange(value: string, mentions: Mention[], added?: Mention): void;
}

export const MentionField = forwardRef<HTMLTextAreaElement, MentionFieldProps>(function MentionField({ value, mentions, onChange, onKeyDown, onSelect, onBlur, onScroll, ...props }, outer) {
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(outer, () => field.current!);
  const paint = useRef<HTMLDivElement>(null);
  const sign = useRef<HTMLSpanElement>(null);
  const keys = useRef<MenuKeys>(null);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [at, setAt] = useState<{ left: number; top: number; bottom: number } | null>(null);
  /** Closed with Escape: this one stays text. */
  const left = useRef<number | null>(null);
  /** Where the caret goes once the new text stands there. */
  const caret = useRef<number | null>(null);
  const look = (el: HTMLTextAreaElement) => {
    const found = el.selectionStart === el.selectionEnd ? triggerIn(el.value.slice(0, el.selectionStart), mentions) : null;
    if (left.current !== null && found?.from !== left.current) left.current = null;
    const next = found && found.from !== left.current ? found : null;
    setTrigger((now) => (now?.sign === next?.sign && now?.query === next?.query && now?.from === next?.from ? now : next));
  };
  useLayoutEffect(() => {
    if (caret.current === null || !field.current) return;
    field.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);
  useLayoutEffect(() => {
    const rect = trigger && sign.current?.getBoundingClientRect();
    setAt(rect ? { left: rect.left, top: rect.top, bottom: rect.bottom } : null);
  }, [trigger?.from, trigger?.sign, value]);
  const change = (event: ChangeEvent<HTMLTextAreaElement>) => { onChange(event.target.value, [...mentions]); look(event.target); };
  const pick = (chosen: Mention) => {
    const el = field.current;
    if (!trigger || !el) return;
    const mention = distinct(chosen, mentions);
    const after = value.slice(el.selectionStart);
    const text = `${mention.token}${/^\s/.test(after) ? "" : " "}`;
    caret.current = trigger.from + text.length;
    setTrigger(null);
    onChange(value.slice(0, trigger.from) + text + after, mentions.some((one) => one.token === mention.token) ? [...mentions] : [...mentions, mention], mention);
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!event.nativeEvent.isComposing) {
      if (trigger && !event.metaKey && !event.ctrlKey && !event.shiftKey && keys.current?.key(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // A mention goes as a whole.
      const { selectionStart: start, selectionEnd: end } = event.currentTarget;
      const token = event.key === "Backspace" && start === end ? mentions.find((one) => value.slice(0, start).endsWith(one.token))?.token : undefined;
      if (token) {
        event.preventDefault();
        caret.current = start - token.length;
        onChange(value.slice(0, start - token.length) + value.slice(start), [...mentions]);
        return;
      }
    }
    onKeyDown?.(event);
  };
  const parts = useMemo(() => {
    const find = finder(mentions);
    const out: { text: string; marked: boolean }[] = [];
    let from = 0;
    for (const found of find ? value.matchAll(find) : []) {
      out.push({ text: value.slice(from, found.index), marked: false }, { text: found[0], marked: true });
      from = found.index! + found[0].length;
    }
    return [...out, { text: value.slice(from), marked: false }];
  }, [value, mentions]);
  return (
    <div className="comp-mention-field">
      <div ref={paint} className="comp-mention-field__paint comp-task-messages__write" aria-hidden="true">
        {parts.map((part, i) => (part.marked ? <mark key={i}>{part.text}</mark> : part.text))}
      </div>
      {trigger && <div className="comp-mention-field__paint comp-task-messages__write" aria-hidden="true">{value.slice(0, trigger.from)}<span ref={sign}>{trigger.sign}</span></div>}
      <GrowingText {...props} ref={field} value={value} onChange={change} onKeyDown={onKey}
        onSelect={(event: SyntheticEvent<HTMLTextAreaElement>) => { look(event.currentTarget); onSelect?.(event); }}
        onBlur={(event) => { setTrigger(null); onBlur?.(event); }}
        onScroll={(event) => { if (paint.current) paint.current.scrollTop = event.currentTarget.scrollTop; onScroll?.(event); }} />
      {trigger && at && <MentionMenu trigger={trigger} at={at} keys={keys} onPick={pick} onClose={() => { left.current = trigger.from; setTrigger(null); }} />}
    </div>
  );
});
