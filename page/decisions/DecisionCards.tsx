// The decision cards as a list that moves (owner, 2026-12-21): a new question fades in from the left
// while the cards below make room; one that leaves flies out to the right, then the cards below close
// up. Only questions that arrive or leave while the list is shown move: the first load, another tab
// and the next page just appear. Nothing moves under reduced motion or while the page is hidden.
// The card the person is answering stays where it is on screen, also at the top of the list and also
// without motion (owner, 2026-12-24): the list scrolls by what came in above it.
import { Component, createRef, type ReactElement, type ReactNode } from "react";
import type { Decision } from "./decisionsApi";

const ENTER_MS = 420;
/** The room opens first, so the new card does not lie over the ones making way. */
const ENTER_DELAY_MS = 140;
const MAKE_ROOM_MS = 360;
const LEAVE_MS = 300;
/** Scrolled further than this, the person is reading: what they see stays where it is. */
const READING_PX = 40;
const EASE_OUT = "cubic-bezier(0.2, 0.8, 0.2, 1)";

export interface DecisionCardsProps {
  items: Decision[];
  /** One card: a single element with the decision's id as its key. */
  render: (decision: Decision) => ReactElement;
  /** Which list this is; another one appears without moving. */
  list: string;
  /** The list has been read. */
  ready: boolean;
  /** More follow after `items`: an older one that shows up then is no new question. */
  hasMore?: boolean;
  /** Shown once the last card has left. */
  empty?: ReactNode;
  /** The person began an answer to this one and has not sent it. */
  started?: (id: string) => boolean;
  /** The questions that arrived above the view and have not been scrolled to. */
  onUnseen?: (ids: ReadonlySet<string>) => void;
}

interface Row { decision: Decision; leaving: boolean }
interface State {
  rows: Row[];
  arrived: ReadonlySet<string>;
  items: Decision[];
  list: string;
  ready: boolean;
  hasMore: boolean;
}

const moves = () => typeof Element.prototype.animate === "function" && !document.hidden
  && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const NONE: ReadonlySet<string> = new Set();
const TOUCHES = ["pointerdown", "focusin", "input"] as const;

export class DecisionCards extends Component<DecisionCardsProps, State, Map<string, number> | null> {
  state: State = { rows: [], arrived: NONE, items: [], list: "", ready: false, hasMore: false };
  private box = createRef<HTMLDivElement>();
  /** Each card as last drawn: a leaving one keeps its last look. */
  private drawn = new Map<string, ReactElement>();
  private making = new Map<string, Animation>();
  private leaving = new Map<string, { animation: Animation; timer: ReturnType<typeof setTimeout> }>();
  /** The card last clicked or typed in. */
  private touched: string | null = null;
  /** The card kept in place at the last change; one that leaves is kept until it is gone. */
  private held: string | null = null;
  private unseen: ReadonlySet<string> = NONE;
  private scroller: HTMLElement | null = null;

  static getDerivedStateFromProps(props: DecisionCardsProps, state: State): Partial<State> | null {
    const { items, list, ready } = props;
    const hasMore = props.hasMore === true;
    if (items === state.items && list === state.list && ready === state.ready) return hasMore === state.hasMore ? null : { hasMore };
    const rows: Row[] = items.map((decision) => ({ decision, leaving: false }));
    let arrived = NONE;
    if (ready && state.ready && list === state.list) {
      const here = new Set(items.map((d) => d.id));
      const before = new Set(state.rows.filter((row) => !row.leaving).map((row) => row.decision.id));
      const newest = Math.max(0, ...state.items.map((d) => d.askedAt));
      arrived = new Set(items.filter((d) => !before.has(d.id) && (!state.hasMore || d.askedAt > newest)).map((d) => d.id));
      // A leaving card stays behind the card it stood behind.
      if (moves()) state.rows.forEach((row, i) => {
        if (here.has(row.decision.id)) return;
        const behind = state.rows[i - 1]?.decision.id;
        rows.splice(behind === undefined ? 0 : rows.findIndex((r) => r.decision.id === behind) + 1, 0, { ...row, leaving: true });
      });
    }
    return { rows, arrived, items, list, ready, hasMore };
  }

  private cards(): Map<string, HTMLElement> {
    const children = this.box.current?.children ?? [];
    return new Map(this.state.rows.flatMap((row, i) => children[i] ? [[row.decision.id, children[i] as HTMLElement] as const] : []));
  }

  /** Where the cards stood on screen, when their set or order is about to change. */
  getSnapshotBeforeUpdate(_props: DecisionCardsProps, before: State): Map<string, number> | null {
    if (before.rows === this.state.rows || !this.box.current) return null;
    const ids = (state: State) => state.rows.map((row) => row.decision.id).join();
    if (ids(before) === ids(this.state)) return null;
    // The DOM still shows the rows of `before`.
    return new Map(before.rows.flatMap((row, i) => {
      const el = this.box.current!.children[i];
      return el ? [[row.decision.id, el.getBoundingClientRect().top] as const] : [];
    }));
  }

  componentDidUpdate(_props: DecisionCardsProps, before: State, stood: Map<string, number> | null) {
    if (before.rows === this.state.rows) return;
    const cards = this.cards();
    for (const { decision: { id }, leaving } of this.state.rows) {
      const el = cards.get(id);
      if (!el) continue;
      if (leaving && !this.leaving.has(id)) this.sendOff(id, el);
      if (!leaving && this.leaving.has(id)) this.takeBack(id, el);
    }
    for (const id of [...this.leaving.keys()]) if (!cards.has(id)) this.forget(id);
    if (before.list !== this.state.list) { this.held = this.touched = null; this.makeRoom(null); this.setUnseen(NONE); }
    if (before.list !== this.state.list || !stood || !this.box.current) return;
    const arrived = before.arrived !== this.state.arrived ? this.state.arrived : NONE;
    this.keepPlace(cards, stood, arrived.size > 0);
    this.look(cards, arrived);
    if (!moves()) return;
    if (arrived.size > 0) {
      for (const id of arrived) {
        cards.get(id)?.animate([{ opacity: 0, translate: "-48px 0" }, { opacity: 1, translate: "0 0" }], { duration: ENTER_MS, delay: ENTER_DELAY_MS, easing: EASE_OUT, fill: "backwards" });
      }
    }
    // Every card goes on from where it stood, also in the middle of an earlier move.
    for (const animation of this.making.values()) animation.cancel();
    this.making.clear();
    const by = [...cards].flatMap(([id, el]) => {
      const was = stood.get(id);
      const delta = was === undefined ? 0 : was - el.getBoundingClientRect().top;
      return Math.abs(delta) < 1 ? [] : [[id, el, delta] as const];
    });
    for (const [id, el, delta] of by) {
      this.making.set(id, el.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }], { duration: MAKE_ROOM_MS, easing: EASE_OUT }));
    }
  }

  /** The card the person is answering: the one with the cursor, else the last one touched whose answer is not sent. */
  private answering(cards: Map<string, HTMLElement>, stood: Map<string, number>): string | null {
    const inView = (id: string) => {
      const el = cards.get(id), top = stood.get(id), view = this.scroller?.getBoundingClientRect();
      return !!el && top !== undefined && !!view && top < view.bottom && top + el.offsetHeight > view.top;
    };
    if (this.held && this.leaving.has(this.held) && inView(this.held)) return this.held;
    // The page may be inside a shadow root, where the document only knows its host.
    const active = (this.box.current?.getRootNode() as Document | ShadowRoot | undefined)?.activeElement ?? null;
    for (const [id, el] of cards) if (active && el.contains(active) && inView(id)) return id;
    // An open choice list holds the focus outside its card.
    for (const [id, el] of cards) if (el.querySelector('[role="combobox"][aria-expanded="true"]') && inView(id)) return id;
    const last = this.touched;
    return last && !this.leaving.has(last) && this.props.started?.(last) && inView(last) ? last : null;
  }

  /** The card being answered stays put. Else, scrolled down, a question that arrives above what is
   *  being read does not push it away. */
  private keepPlace(cards: Map<string, HTMLElement>, stood: Map<string, number>, arrived: boolean) {
    const { scroller } = this;
    if (!scroller) return;
    this.held = this.answering(cards, stood);
    if (this.held) {
      const by = cards.get(this.held)!.getBoundingClientRect().top - stood.get(this.held)!;
      if (Math.abs(by) < 1) return;
      // A short list has no room to scroll: it is made longer below.
      if (by > 0) this.makeRoom(scroller.scrollTop + by);
      scroller.scrollTop += by;
      return;
    }
    this.makeRoom(null);
    if (!arrived || scroller.scrollTop <= READING_PX) return;
    const edge = scroller.getBoundingClientRect().top;
    let above = 0;
    for (const [id, el] of cards) {
      const was = stood.get(id);
      if (was === undefined) { above++; continue; }
      if (was + el.offsetHeight <= edge) continue;
      if (above > 0) scroller.scrollTop += el.getBoundingClientRect().top - was;
      return;
    }
  }

  /** Let the list scroll this far down, or (null) only as far as its cards go. */
  private makeRoom(top: number | null) {
    const list = this.box.current?.parentElement;
    if (!list || !this.scroller) return;
    list.style.minHeight = top === null ? "" : `${Math.ceil(top) + this.scroller.clientHeight}px`;
  }

  /** Which of the new questions the person has not seen: their top is above the view. */
  private look(cards: Map<string, HTMLElement>, arrived: ReadonlySet<string> = NONE) {
    if (!this.scroller || (this.unseen.size === 0 && arrived.size === 0)) return;
    const edge = this.scroller.getBoundingClientRect().top - READING_PX;
    this.setUnseen(new Set([...cards].flatMap(([id, el]) =>
      (this.unseen.has(id) || arrived.has(id)) && !this.leaving.has(id) && el.getBoundingClientRect().top < edge ? [id] : [])));
  }

  private setUnseen(ids: ReadonlySet<string>) {
    if (ids.size === this.unseen.size && [...ids].every((id) => this.unseen.has(id))) return;
    this.unseen = ids;
    this.props.onUnseen?.(ids);
  }

  private onScroll = () => {
    const list = this.box.current?.parentElement, { scroller } = this;
    if (!list || !scroller) return;
    // Scrolled back up, the room made below goes again.
    if (list.style.minHeight && scroller.scrollTop + scroller.clientHeight < parseFloat(list.style.minHeight) - 1) this.makeRoom(scroller.scrollTop);
    if (this.unseen.size > 0) this.look(this.cards());
  };

  private onTouch = (e: Event) => {
    const at = e.target as Node;
    for (const [id, el] of this.cards()) if (el.contains(at)) this.touched = id;
  };

  componentDidMount() {
    this.scroller = this.box.current?.closest<HTMLElement>(".comp-task-decisions__scroll") ?? null;
    this.scroller?.addEventListener("scroll", this.onScroll, { passive: true });
    // Not only focus: a click on a button does not focus it in WebKit.
    for (const type of TOUCHES) this.box.current?.addEventListener(type, this.onTouch);
  }

  componentWillUnmount() {
    this.scroller?.removeEventListener("scroll", this.onScroll);
    for (const { timer } of this.leaving.values()) clearTimeout(timer);
  }

  private sendOff(id: string, el: HTMLElement) {
    el.inert = true;
    const animation = el.animate([{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: "96px 0" }],
      { duration: LEAVE_MS, easing: "cubic-bezier(0.4, 0, 0.8, 0.4)", fill: "forwards" });
    // A timer, not the animation's end: a page hidden meanwhile still drops the card.
    const timer = setTimeout(() => this.setState((state) => ({ rows: state.rows.filter((row) => !(row.leaving && row.decision.id === id)) })), LEAVE_MS);
    this.leaving.set(id, { animation, timer });
  }

  private forget(id: string) {
    const gone = this.leaving.get(id);
    if (!gone) return;
    clearTimeout(gone.timer);
    this.leaving.delete(id);
    this.drawn.delete(id);
  }

  /** It is in the list again before it was gone. */
  private takeBack(id: string, el: HTMLElement) {
    this.leaving.get(id)?.animation.cancel();
    this.forget(id);
    el.inert = false;
  }

  render() {
    const { rows, ready } = this.state;
    return (
      <>
        <div ref={this.box} className="comp-task-decisions__cards">
          {rows.map(({ decision, leaving }) => {
            const kept = leaving ? this.drawn.get(decision.id) : undefined;
            const card = kept ?? this.props.render(decision);
            this.drawn.set(decision.id, card);
            return card;
          })}
        </div>
        {ready && rows.length === 0 && this.props.empty}
      </>
    );
  }
}
