// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// The workshop tools of a board: a vote on its notes, a shared timer and reactions.

import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { SharedBoard } from '../collab/board-collab.js';
import type { BoardFrame, BoardJson, BoardObject } from '../model.js';
import { formatTimer, textOf } from './board-model.js';
import { BOARD_REACTIONS, type BoardReaction, type WhiteboardEditorLabels } from './labels.js';

/** The emoji each reaction shows. */
export const REACTION_EMOJI: Readonly<Record<BoardReaction, string>> = {
  like: '👍',
  heart: '❤️',
  laugh: '😂',
  party: '🎉',
  doubt: '🤔',
  applause: '👏',
};

export interface VotePanelProps {
  shared: SharedBoard;
  board: BoardJson;
  labels: WhiteboardEditorLabels;
  /** Whether this person may start, cast and end votes: writers only. */
  canVote: boolean;
  voter: string;
  now: () => number;
  /** A frame selected, offered as the scope. */
  selectedFrame: BoardFrame | null;
}

/** Start, follow and end a vote; the results of the last one. */
export function VotePanel({ shared, board, labels, canVote, voter, now, selectedFrame }: Readonly<VotePanelProps>): ReactElement {
  const running = shared.runningVote();
  const frames = (board.objects ?? []).filter((object): object is BoardFrame => object.type === 'frame');
  const [scope, setScope] = useState<string>(selectedFrame?.id ?? '');
  const [allowance, setAllowance] = useState(3);
  const [confirming, setConfirming] = useState(false);
  const objects = new Map((board.objects ?? []).map((object) => [object.id, object]));
  const last = board.votes?.[board.votes.length - 1];
  if (running) {
    const left = running.votesPerPerson - shared.ballot(voter).length;
    return (
      <section className="rely-board-panel" aria-label={labels.vote}>
        <h3>{labels.vote}</h3>
        <p>{running.frameId ? textOf(objects.get(running.frameId) ?? ({} as BoardObject)) || labels.untitledFrame : labels.wholeBoard}</p>
        {canVote && <p role="status">{left > 0 ? labels.votesLeft(left) : labels.noVotesLeft}</p>}
        {canVote &&
          (confirming ? (
            <div role="group" aria-label={labels.endVoteConfirm}>
              <p>{labels.endVoteConfirm}</p>
              <button type="button" className="rely-tool" onClick={() => { shared.endVote(false); setConfirming(false); }}>
                {labels.endVote}
              </button>
              <button type="button" className="rely-tool" onClick={() => setConfirming(false)}>
                {labels.cancel}
              </button>
            </div>
          ) : (
            <button type="button" className="rely-tool" onClick={() => setConfirming(true)}>
              {labels.endVote}
            </button>
          ))}
      </section>
    );
  }
  const notesInScope = (board.objects ?? []).some((object) => object.type === 'note' && (scope === '' || object.frameId === scope));
  return (
    <section className="rely-board-panel" aria-label={labels.vote}>
      <h3>{labels.vote}</h3>
      {canVote && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            shared.startVote(scope === '' ? null : scope, allowance, now());
          }}
        >
          <label>
            {labels.voteScope}
            <select className="rely-tool-select" value={scope} onChange={(event) => setScope(event.target.value)}>
              <option value="">{labels.wholeBoard}</option>
              {frames.map((frame) => (
                <option key={frame.id} value={frame.id}>
                  {frame.title?.trim() || labels.untitledFrame}
                </option>
              ))}
            </select>
          </label>
          <label>
            {labels.votesPerPerson}
            <input
              type="number"
              min={1}
              max={20}
              value={allowance}
              onChange={(event) => setAllowance(Math.min(20, Math.max(1, Number(event.target.value) || 1)))}
            />
          </label>
          <button type="submit" className="rely-tool" disabled={!notesInScope}>
            {labels.startVote}
          </button>
        </form>
      )}
      {last && (
        <div>
          <h4>{labels.voteResults}</h4>
          {last.endedAutomatically && <p>{labels.voteEndedAutomatically}</p>}
          <ol>
            {(last.totals ?? []).map((total) => (
              <li key={total.objectId}>
                {textOf(objects.get(total.objectId) ?? ({} as BoardObject)) || '...'}:{labels.votes(total.count)}
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function beep(): void {
  const AudioContextType = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (!AudioContextType) return;
  const context = new AudioContextType();
  const oscillator = context.createOscillator();
  oscillator.frequency.value = 880;
  oscillator.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.4);
  oscillator.onended = () => void context.close();
}

export interface TimerControlProps {
  shared: SharedBoard;
  labels: WhiteboardEditorLabels;
  canControl: boolean;
  now: () => number;
}

/** The shared countdown: shown to everybody, run by writers. */
export function TimerControl({ shared, labels, canControl, now }: Readonly<TimerControlProps>): ReactElement {
  const timer = shared.timer();
  const [, tick] = useState(0);
  const [minutes, setMinutes] = useState(5);
  const [seconds, setSeconds] = useState(0);
  const [sound, setSound] = useState(false);
  const rang = useRef<number | null>(null);
  const remaining = shared.timerRemaining(now());
  useEffect(() => {
    if (timer.status !== 'running') return undefined;
    const interval = setInterval(() => tick((value) => value + 1), 250);
    return () => clearInterval(interval);
  }, [timer.status]);
  const expired = timer.status === 'running' && remaining === 0;
  useEffect(() => {
    if (expired && sound && rang.current !== timer.endsAt) {
      rang.current = timer.endsAt ?? null;
      beep();
    }
  }, [expired, sound, timer.endsAt]);
  return (
    <section className="rely-board-panel" aria-label={labels.timer}>
      <h3>{labels.timer}</h3>
      <p className="rely-board-timer" role="timer" aria-live="off">
        {expired ? labels.timeUp : formatTimer(timer.status === 'idle' ? timer.durationMs || (minutes * 60 + seconds) * 1000 : remaining)}
      </p>
      {canControl && timer.status === 'idle' && (
        <div className="rely-board-timer-set">
          <label>
            {labels.timerMinutes}
            <input type="number" min={0} max={99} value={minutes} onChange={(event) => setMinutes(Math.min(99, Math.max(0, Number(event.target.value) || 0)))} />
          </label>
          <label>
            {labels.timerSeconds}
            <input type="number" min={0} max={59} value={seconds} onChange={(event) => setSeconds(Math.min(59, Math.max(0, Number(event.target.value) || 0)))} />
          </label>
          <button type="button" className="rely-tool" disabled={minutes * 60 + seconds < 1} onClick={() => shared.startTimer((minutes * 60 + seconds) * 1000, now())}>
            {labels.timerStart}
          </button>
        </div>
      )}
      {canControl && timer.status === 'running' && !expired && (
        <button type="button" className="rely-tool" onClick={() => shared.pauseTimer(now())}>
          {labels.timerPause}
        </button>
      )}
      {canControl && timer.status === 'paused' && (
        <button type="button" className="rely-tool" onClick={() => shared.resumeTimer(now())}>
          {labels.timerResume}
        </button>
      )}
      {canControl && timer.status !== 'idle' && (
        <button type="button" className="rely-tool" onClick={() => shared.resetTimer()}>
          {labels.timerReset}
        </button>
      )}
      <label className="rely-board-check">
        <input type="checkbox" checked={sound} onChange={(event) => setSound(event.target.checked)} />
        {labels.sound}
      </label>
    </section>
  );
}

export interface ReactionPickerProps {
  labels: WhiteboardEditorLabels;
  onReact: (reaction: BoardReaction) => void;
}

export function ReactionPicker({ labels, onReact }: Readonly<ReactionPickerProps>): ReactElement {
  return (
    <div className="rely-tool-group" role="group" aria-label={labels.reactions}>
      {BOARD_REACTIONS.map((reaction) => (
        <button key={reaction} type="button" className="rely-tool" title={labels.reactionNames[reaction]} aria-label={labels.reactionNames[reaction]} onClick={() => onReact(reaction)}>
          <span aria-hidden="true">{REACTION_EMOJI[reaction]}</span>
        </button>
      ))}
    </div>
  );
}
