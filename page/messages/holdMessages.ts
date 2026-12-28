// While the person changes a message, or is asked whether it goes, no agent gets it (owner, 2026-12-28). The backend holds it for
// five minutes; the page says it again as long as it lasts, so a page that was closed keeps no message for good.
import { call } from "./messagesApi";

const AGAIN_MS = 2 * 60 * 1000;

export interface Hold {
  /** The messages that are held; a message that is not among them was picked up already. `null`: it could not be asked. */
  held: Promise<string[] | null>;
  /** Nothing was changed: the agents get them now. */
  letGo(): void;
  /** They are gone. */
  end(): void;
}

/** What is held for each reason now: a message under two of them is let go with the last. */
const holds = new Set<Set<string>>();

/** Holds messages, or all of some threads that the person wrote and nobody picked up. */
export function holdMessages(ctx: unknown, which: { ids?: string[]; threadIds?: string[] }): Hold {
  const mine = new Set<string>();
  holds.add(mine);
  const ask = () => call<{ held: string[] }>(ctx, "holdMessages", { ...which, hold: true }).then(({ held }) => { held.forEach((id) => mine.add(id)); return held; }, (cause) => {
    console.warn("[task] the message was not held:", cause);
    return null;
  });
  let last = ask();
  const held = last;
  const timer = setInterval(() => { last = ask(); }, AGAIN_MS);
  const end = () => { clearInterval(timer); holds.delete(mine); };
  return {
    held,
    end,
    letGo: () => {
      end();
      // After what was asked last, or it would be held again.
      void last.then(() => {
        const ids = [...mine].filter((id) => ![...holds].some((other) => other.has(id)));
        if (ids.length > 0) return call(ctx, "holdMessages", { ids, hold: false });
      }).catch((cause) => console.warn("[task] the message was not let go; it goes out in a few minutes:", cause));
    },
  };
}
