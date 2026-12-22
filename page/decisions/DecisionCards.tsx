// The decision cards as a list that moves (owner, 2026-12-21): a new question fades in from the left
// while the cards below make room; one that leaves flies out to the right, then the cards below close
// up. Only questions that arrive or leave while the list is shown move: the first load, another tab
// and the next page just appear. Nothing moves under reduced motion or while the page is hidden.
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

export class DecisionCards extends Component<DecisionCardsProps, State, Map<string, number> | null> {
  state: State = { rows: [], arrived: NONE, items: [], list: "", ready: false, hasMore: false };
  private box = createRef<HTMLDivElement>();
  /** Each card as last drawn: a leaving one keeps its last look. */
  private drawn = new Map<string, ReactElement>();
  private making = new Map<string, Animation>();
  private leaving = new Map<string, { animation: Animation; timer: ReturnType<typeof setTimeout> }>();

  static getDerivedStateFromProps(props: DecisionCardsProps, state: State): Partial<State> | null {
    const { items, list, ready } = props;
    const hasMore = props.hasMore === true;
    if (items === state.items && list === state.list && ready === state.ready) return hasMore === state.hasMore ? null : { hasMore };
    const rows: Row[] = items.map((decision) => ({ decision, leaving: false }));
    let arrived = NONE;
    if (ready && state.ready && list === state.list && moves()) {
      const here = new Set(items.map((d) => d.id));
      const before = new Set(state.rows.filter((row) => !row.leaving).map((row) => row.decision.id));
      const newest = Math.max(0, ...state.items.map((d) => d.askedAt));
      arrived = new Set(items.filter((d) => !before.has(d.id) && (!state.hasMore || d.askedAt > newest)).map((d) => d.id));
      // A leaving card stays behind the card it stood behind.
      state.rows.forEach((row, i) => {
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
    if (before.rows === this.state.rows || !this.box.current || !moves()) return null;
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
    if (before.list !== this.state.list || !stood || !this.box.current) return;
    if (before.arrived !== this.state.arrived) {
      for (const id of this.state.arrived) {
        cards.get(id)?.animate([{ opacity: 0, translate: "-48px 0" }, { opacity: 1, translate: "0 0" }], { duration: ENTER_MS, delay: ENTER_DELAY_MS, easing: EASE_OUT, fill: "backwards" });
      }
    }
    if (before.arrived !== this.state.arrived) this.keepPlace(cards, stood);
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

  /** Scrolled down, a question that arrives above what is being read does not push it away. */
  private keepPlace(cards: Map<string, HTMLElement>, stood: Map<string, number>) {
    const scroller = this.box.current?.closest<HTMLElement>(".comp-task-decisions__scroll");
    if (!scroller || scroller.scrollTop <= READING_PX) return;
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

  componentWillUnmount() {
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
