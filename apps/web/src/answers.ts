/**
 * The record of a round's answers (DESIGN.md, Interaction: the playable round; Charlie,
 * 2026-11-28): every answered question in the order it landed, how many stations it left,
 * and which ones it ruled out. Rebuilt from the seeker's own view, one answer at a time,
 * with the engine's filter, so it holds nothing the seeker wasn't told, and survives a
 * reload. Nothing here exists before an answer: no counts before asking.
 */

import type { Dataset } from "@subway-seek/data";
import {
  type Answer,
  type AskContext,
  filterCandidates,
  isAnswered,
  type Question,
  type SoloView,
} from "@subway-seek/engine";
import { create } from "zustand";

export interface AnswerRecord {
  /** Its index in view.asked. */
  index: number;
  q: Question;
  ctx: AskContext;
  answer: Answer;
  at: number;
  answerAt: number;
  vetoed: boolean;
  randomizedFrom?: Question;
  /** Stations possible before and after it. */
  before: number;
  after: number;
  /** The stations it ruled out. */
  cleared: number[];
}

const cache = new WeakMap<SoloView, AnswerRecord[]>();

/** Every answered question in the order it landed, with what each ruled out. */
export function answerRecords(ds: Dataset, view: SoloView): AnswerRecord[] {
  const hit = cache.get(view);
  if (hit) return hit;
  const answered = view.asked
    .map((a, index) => ({ a, index }))
    .filter((x) => isAnswered(x.a))
    .sort((x, y) => x.a.answerAt - y.a.answerAt || x.index - y.index);
  let cands: readonly number[] = view.reachable;
  const out: AnswerRecord[] = [];
  for (const { a, index } of answered) {
    if (!isAnswered(a)) continue;
    const next = filterCandidates(ds, cands, [a]);
    const keep = new Set(next);
    const answer = a.answer as Answer;
    out.push({
      index,
      q: a.q,
      ctx: a.ctx,
      answer,
      at: a.at,
      answerAt: a.answerAt,
      vetoed: typeof answer === "object" && answer !== null && "vetoed" in answer,
      randomizedFrom: (a as { randomizedFrom?: Question }).randomizedFrom,
      before: cands.length,
      after: next.length,
      cleared: cands.filter((c) => !keep.has(c)),
    });
    cands = next;
  }
  cache.set(view, out);
  return out;
}

/**
 * The answer whose work the map shows: the one tapped in the record, or else the latest
 * that ruled anything out.
 */
export function shownRecord(records: readonly AnswerRecord[], focus: number | null) {
  if (focus !== null) return records.find((r) => r.index === focus) ?? null;
  return [...records].reverse().find((r) => r.cleared.length > 0) ?? null;
}

/** The answer tapped in the record (its index in view.asked), or null. */
export const useAnswerFocus = create<{
  focus: number | null;
  setFocus: (index: number | null) => void;
}>((set) => ({
  focus: null,
  setFocus: (focus) => set({ focus }),
}));

/** A request to move the map to a station, read by MapView. */
export const useMapAim = create<{
  aim: { lon: number; lat: number; at: number } | null;
  aimAt: (lon: number, lat: number) => void;
}>((set) => ({
  aim: null,
  aimAt: (lon, lat) => set({ aim: { lon, lat, at: Date.now() } }),
}));
