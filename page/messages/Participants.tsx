// Who is part of a thread, under its title (owner, 2026-12-29): their pictures in a row, and on a click the list, with who else
// can read it. Until threads are kept apart (private-threads plan) that is everybody on the board, and the list says so.
import { useState } from "react";
import { Button, Modal } from "@rightplace/ui";
import { ActorName, agentName, isMe, personName, usePeople } from "../lib/people";
import { ActorIcon } from "./ActorIcon";
import { partyKey, type Party } from "./messagesApi";

/** `wrote`: how many messages of the thread; 0: only written to. */
export interface Participant extends Party { wrote: number }

/** So many pictures stand in the row; the list has them all. */
const SHOWN = 8;
const ROLES: Record<string, string> = { owner: "Owner", admin: "Admin" };
const rank = (role: string | undefined) => (role === "owner" ? 0 : role === "admin" ? 1 : 2);

/** `onContinue`: goes on in a new thread with more people; absent where anybody can be named, and for who only reads. */
export function Participants({ participants, onContinue }: { participants: readonly Participant[]; onContinue?: () => void }) {
  const [open, setOpen] = useState(false);
  const all = usePeople();
  const nameOf = (party: Party) => party.kind === "everyone" ? "Everyone on this board" : party.kind === "user" ? personName(all, party) : agentName(all, party) || "Agent";
  if (participants.length === 0) return null;
  const shown = participants.slice(0, participants.length > SHOWN ? SHOWN - 1 : SHOWN);
  const names = participants.map(nameOf);
  const label = `${participants.length} in this thread: ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`;
  const there = new Set(participants.map((party) => partyKey(party)));
  const readers = all.shared && !there.has("everyone")
    ? all.people.filter((person) => !there.has(partyKey({ kind: "user", accountId: person.accountId }))).sort((a, b) => rank(a.role) - rank(b.role)) : [];
  const roleOf = (party: Party) => all.shared && party.kind === "user" ? ROLES[all.people.find((person) => (party.accountId ? person.accountId === party.accountId : person.me && isMe(all, party)))?.role ?? ""] : undefined;
  const row = (party: Party, note: string | undefined) => (
    <li key={partyKey(party)} className="comp-task-participants__person" data-rp-type="task.participant" data-rp-id={partyKey(party)} data-rp-label={nameOf(party)}>
      <ActorIcon actor={party} size={24} />
      <span className="comp-task-participants__name">{party.kind === "everyone" ? nameOf(party) : <ActorName actor={party}>{nameOf(party)}</ActorName>}</span>
      <span className="comp-task-participants__note">{[roleOf(party), note].filter(Boolean).join(" · ")}</span>
    </li>
  );
  return (
    <>
      <button type="button" className="comp-task-participants" title={label} aria-label={label} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="comp-task-participants__row">{shown.map((party) => <ActorIcon key={partyKey(party)} actor={party} size={24} />)}</span>
        {participants.length > shown.length && <span className="comp-task-participants__more">+{participants.length - shown.length}</span>}
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} maxWidth={400} aria-label="People in this thread">
          <Modal.Header><h2 className="font-semibold tracking-tight">People in this thread</h2></Modal.Header>
          <Modal.Body>
            <div className="comp-task-participants__lists">
              <h3 className="comp-task-participants__head">Participants ({participants.length})</h3>
              <ul>{participants.map((party) => row(party, party.wrote === 0 ? "Not written yet" : party.wrote === 1 ? "1 message" : `${party.wrote} messages`))}</ul>
              {readers.length > 0 && <><h3 className="comp-task-participants__head">Can read ({readers.length})</h3><ul>{readers.map((person) => row({ kind: "user", accountId: person.accountId, name: person.name }, undefined))}</ul></>}
              {all.shared && <p className="comp-task-participants__line">Everyone on this board can read this.</p>}
              {onContinue && <Button size="sm" variant="outline" className="comp-task-participants__continue" onClick={() => { setOpen(false); onContinue(); }}>Continue with more people</Button>}
            </div>
          </Modal.Body>
        </Modal>
      )}
    </>
  );
}
