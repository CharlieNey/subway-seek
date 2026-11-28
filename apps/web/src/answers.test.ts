import { loadDataset } from "@subway-seek/data/node";
import {
  applySoloIntent,
  buildIndex,
  createSoloRound,
  hashString,
  type SoloRound,
  seededRandom,
  soloView,
  stationOnly,
  type TimetableIndex,
} from "@subway-seek/engine";
import { beforeAll, describe, expect, it } from "vitest";
import { answerRecords, shownRecord } from "./answers.ts";

let idx: TimetableIndex;
beforeAll(() => {
  idx = buildIndex(loadDataset());
});

function round(seed: string): SoloRound {
  const hub = idx.ds.stations.findIndex((s) => s.id === "127");
  return stationOnly(
    createSoloRound(idx, {
      hub,
      hideStart: 10 * 3600,
      random: seededRandom(hashString(seed)),
      difficulty: "easy",
    }),
  );
}

function ask(r: SoloRound, question: Parameters<typeof applySoloIntent>[1], t: number) {
  const res = applySoloIntent(r, question, t, idx);
  if (!res.ok) throw new Error(res.error);
  return res.round;
}

describe("the record of answers", () => {
  it("lists each answer with what it ruled out, matching the server's counts", () => {
    let r = round("answers");
    const t = r.seekStart;
    r = ask(r, { type: "ask", question: { kind: "radar", miles: 2 } }, t);
    r = ask(r, { type: "ask", question: { kind: "borough" } }, t + 5 * 60);
    const view = soloView(r, t + 5 * 60, idx);
    const records = answerRecords(idx.ds, view);
    expect(records).toHaveLength(2);
    expect(records[0]?.before).toBe(view.reachable.length);
    for (const [i, rec] of records.entries()) {
      // The server's own count after that answer.
      expect(rec.after).toBe(view.asked[rec.index]?.remaining);
      expect(rec.before - rec.after).toBe(rec.cleared.length);
      if (i > 0) expect(rec.before).toBe(records[i - 1]?.after);
    }
    // What's left is the view's candidates.
    expect(records.at(-1)?.after).toBe(view.candidates.length);
    // None it ruled out is still possible.
    for (const rec of records)
      for (const c of rec.cleared) expect(view.candidates.includes(c)).toBe(false);
  });

  it("shows the latest answer that ruled anything out, or the one tapped", () => {
    let r = round("answers");
    const t = r.seekStart;
    r = ask(r, { type: "ask", question: { kind: "radar", miles: 2 } }, t);
    r = ask(r, { type: "ask", question: { kind: "borough" } }, t + 5 * 60);
    const records = answerRecords(idx.ds, soloView(r, t + 5 * 60, idx));
    const latest = [...records].reverse().find((x) => x.cleared.length > 0);
    expect(shownRecord(records, null)).toBe(latest ?? null);
    expect(shownRecord(records, records[0]?.index ?? -1)).toBe(records[0]);
  });

  it("is empty before any answer: nothing is shown before asking", () => {
    const r = round("answers");
    expect(answerRecords(idx.ds, soloView(r, r.seekStart, idx))).toEqual([]);
  });
});
