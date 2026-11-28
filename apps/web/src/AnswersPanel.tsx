/**
 * The Answers tab (Charlie, 2026-11-28): which stations it could still be, and every
 * question you've asked with its answer, in order, one tap away all round. Tapping an
 * answer shows on the map what it ruled out; tapping a station moves the map to it. All
 * of it is what the seeker has been told already: nothing here comes before an answer.
 */
import {
  describeQuestion,
  distanceMeters,
  questionOrigin,
  type SoloView,
} from "@subway-seek/engine";
import { useState } from "react";
import { type AnswerRecord, answerRecords, useAnswerFocus, useMapAim } from "./answers.ts";
import { answerWord, hhmm, shortQuestion } from "./ask.ts";
import { cn } from "./cn.ts";
import type { World } from "./game.ts";
import { GiveUpLink } from "./giveUp.tsx";
import { usePlayLayout } from "./layout.ts";
import { complexLabel } from "./names.ts";
import { stillPossible, useNotHereList } from "./notHere.ts";
import { pickStation } from "./RideThere.tsx";
import { routesFor } from "./routes.ts";
import { familyOf } from "./ui/family.ts";
import { Bullets, FamilySquare, Rule } from "./ui/vocab.tsx";

/** How many station names show before "Show all". */
const FIRST_NAMES = 24;

function StationList({ world, view, t }: { world: World; view: SoloView; t: number }) {
  const notHere = useNotHereList(view);
  const aimAt = useMapAim((s) => s.aimAt);
  const [all, setAll] = useState(false);
  const here = questionOrigin(view.seeker, t, world.idx);
  const possible = stillPossible(view, notHere)
    .map((c) => ({ c, d: distanceMeters(here, world.ds.complexes[c] ?? here) }))
    .sort((a, b) => a.d - b.d);
  const shown = all ? possible : possible.slice(0, FIRST_NAMES);
  return (
    <section className="mx-4 mt-3">
      <Rule>
        {possible.length} {possible.length === 1 ? "station it could be" : "stations it could be"}
      </Rule>
      <p className="pt-1.5 text-[12px] text-ink-2">
        Nearest first. Tap one to see how to get there, and ride there.
      </p>
      <ul className="sc-station-list pt-1">
        {shown.map(({ c }) => {
          const cx = world.ds.complexes[c];
          if (!cx) return null;
          return (
            <li key={c}>
              <button
                type="button"
                className="sc-focus"
                onClick={() => {
                  aimAt(cx.lon, cx.lat);
                  pickStation(c);
                }}
              >
                <span className="sc-poss" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{complexLabel(world.ds, c)}</span>
                <Bullets routes={routesFor(world, cx.routes)} size={15} />
              </button>
            </li>
          );
        })}
      </ul>
      {possible.length > FIRST_NAMES && (
        <button
          type="button"
          className="sc-focus mt-1 text-[12.5px] text-ink-2 underline decoration-grout underline-offset-2"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${possible.length}`}
        </button>
      )}
      {notHere.length > 0 && (
        <p className="pt-2 text-[12px] text-ink-2">
          Checked, not here: {notHere.map((c) => complexLabel(world.ds, c)).join(", ")}
        </p>
      )}
    </section>
  );
}

/** One answer: its number, the question, the answer, where and when, and the count. */
function RecordRow({
  world,
  rec,
  n,
  selected,
  onSelect,
}: {
  world: World;
  rec: AnswerRecord;
  n: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const from = complexLabel(world.ds, rec.ctx.origin.complex);
  return (
    <li>
      <button
        type="button"
        className={cn("sc-record sc-focus", selected && "selected")}
        aria-pressed={selected}
        onClick={onSelect}
      >
        <span className="sc-record-n">{n}</span>
        <span className="min-w-0 flex-1">
          <span className="sc-record-q">
            <FamilySquare family={familyOf(rec.q)} /> {describeQuestion(rec.q, world.ds, rec.ctx)}
          </span>
          <span className="sc-record-a">
            {rec.vetoed ? (
              "Vetoed: no answer, and closed for the round"
            ) : (
              <>
                <b>{answerWord(rec.answer, rec.q, world.idx)}</b> · {rec.before} → {rec.after}{" "}
                {rec.after === 1 ? "station" : "stations"}
              </>
            )}
          </span>
          <span className="sc-record-where">
            From {from} at {hhmm(rec.at)}
            {rec.randomizedFrom
              ? ` · the hider swapped it; you asked: ${shortQuestion(rec.randomizedFrom)}`
              : ""}
          </span>
        </span>
      </button>
    </li>
  );
}

/** Every answer so far, in order; tapping one shows on the map what it ruled out. */
export function AnswerList({ world, view }: { world: World; view: SoloView }) {
  const records = answerRecords(world.ds, view);
  const focus = useAnswerFocus((s) => s.focus);
  const setFocus = useAnswerFocus((s) => s.setFocus);
  return (
    <section className="mx-4 mt-4">
      <Rule>Your questions · {records.length}</Rule>
      {records.length === 0 ? (
        <p className="pt-2 text-[12.5px] text-ink-2">
          No answers yet. Ask a question on the Ask tab, and its answer goes here.
        </p>
      ) : (
        <>
          <p className="pt-1.5 text-[12px] text-ink-2">
            Tap one to see on the map what it ruled out.
          </p>
          <ol className="flex flex-col gap-1.5 pt-1.5">
            {records.map((rec, i) => (
              <RecordRow
                key={`${rec.index}-${rec.at}`}
                world={world}
                rec={rec}
                n={i + 1}
                selected={focus === rec.index}
                onSelect={() => setFocus(focus === rec.index ? null : rec.index)}
              />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** The Answers tab. */
export function AnswersPanel({ world, view, t }: { world: World; view: SoloView; t: number }) {
  const stack = usePlayLayout() === "stack";
  return (
    <>
      <AnswerList world={world} view={view} />
      <StationList world={world} view={view} t={t} />
      {stack && (
        <p className="mx-4 mt-5">
          <GiveUpLink view={view} />
        </p>
      )}
    </>
  );
}
