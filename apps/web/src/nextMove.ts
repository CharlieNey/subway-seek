/**
 * The next move (DESIGN.md, Interaction: the playable round, 2026-11-27). One plain line
 * that always says what to do now, and the one control it points at.
 *
 * Pure, and blind to the hider: it reads only what the seeker's screen already shows (the
 * stations still possible, the questions asked and when, where you are, the armed question)
 * and the public timetable. The suggested question and the train it points at come from
 * the same chooser and planner the bots and the difficulty bands use, run on the
 * candidates alone, so two rounds with the same view get the same advice.
 */
import {
  type AskContext,
  anyReady,
  categoryOf,
  chooseQuestion,
  closedQuestions,
  distanceMeters,
  isAnswered,
  type MapQuestion,
  nearestToCentre,
  nextReadyAt,
  planFromPlatform,
  planOnTrain,
  QUESTION_GAP_SECONDS,
  type Question,
  questionKey,
  questionOrigin,
  questionPool,
  resolve,
  type SoloView,
  type TimetableIndex,
  thriftyQuestion,
} from "@subway-seek/engine";
import { hhmm as clockText } from "./ask.ts";
import { complexLabel, displayName } from "./names.ts";
import { NOT_HERE_AFTER_SECONDS, stillPossible } from "./notHere.ts";

export type NextTarget =
  | { kind: "none" }
  /** The Ask tab, when the move is a question and you're on Travel. */
  | { kind: "askTab" }
  /** The suggested question's chip. */
  | { kind: "question"; q: Question }
  /** The confirm at the foot of the panel, once a question is chosen. */
  | { kind: "askButton" }
  /** The Travel tab, when the move is a train and you're on Ask. */
  | { kind: "travelTab" }
  /** A departure row on the platform board: this route, this way. */
  | { kind: "board"; route: number; dir: number }
  /** A stop on the train's stop list: get off there. */
  | { kind: "stop"; stop: number }
  /** A platform change on foot: the Walk button for that platform. */
  | { kind: "transfer"; to: number }
  /** Aboard a train that hasn't left and heads the wrong way: step back off. */
  | { kind: "stayOff" }
  /** Ride there at the foot of the panel, once a station is chosen (ride.ts). */
  | { kind: "rideButton" };

export interface NextMove {
  line: string;
  target: NextTarget;
  /** The train or platform change it named, to hold on to next time (see Hold). */
  hold?: Hold;
}

/**
 * The train or platform change the line named, held while it's still on offer: the same
 * platform, the train not yet gone, and no new answer since. Without it the planner's
 * choice flips as departures come and go, and the line reads as changing its mind.
 */
export interface Hold {
  station: number;
  answers: number;
  trip?: number;
  transfer?: number;
  /** The station it was heading for: kept while it's still possible, so no U-turns. */
  goal?: number;
}

/** With this many left or fewer, go and check the nearest rather than the middle. */
export const CHECK_NEAREST_AT = 12;

export interface NextMoveInput {
  idx: TimetableIndex;
  view: SoloView;
  t: number;
  tab: "travel" | "ask" | "answers";
  armed: Question | null;
  /** Whether the armed question can be asked now (no blocker). */
  armedReady: boolean;
  /** Offer a good next question (practice rounds). */
  suggest: boolean;
  /** A first round: suggest only from the questions it shows (SIMPLE_KINDS). */
  firstRound?: boolean;
  /** Stations you've stood in this round, so not theirs (notHere.ts). */
  notHere?: readonly number[];
  /** What the line named last time (NextMove.hold). */
  hold?: Hold | null;
  /** The station checked last, and when: "Not here" is said for it, once (notHere.ts). */
  justChecked?: { complex: number; at: number } | null;
  /** The station chosen to ride to, whether you're riding, and when you'd be there (ride.ts). */
  ride?: { dest: number; riding: boolean; arrive: number | null } | null;
}

/** The questions a first round shows before "More questions" (AskPanel.tsx). */
export const SIMPLE_KINDS: readonly Question["kind"][] = [
  "radar",
  "route",
  "borough",
  "express",
  "moreRoutes",
];

/**
 * Whether to offer a good next question: only as teaching, inside the guided first round
 * (Charlie, 2026-11-27). Never in the daily, not in later practice rounds, and not once
 * the guide was skipped.
 */
export function offersSuggestion({
  daily,
  firstRound,
  guide,
}: {
  daily: boolean;
  firstRound: boolean;
  guide: "new" | "done" | "skipped";
}): boolean {
  // The guide showing (a first round, or "Play the guided round" again), or the rest of
  // a first round the guide was finished in.
  return !daily && guide !== "skipped" && (guide === "new" || firstRound);
}

/** An answer on its way: asked, its window still running. */
export function answerPending(view: SoloView, t: number): boolean {
  return view.asked.some((a) => !isAnswered(a) && a.answerAt > t && categoryOf(a.q) !== "onFoot");
}

/** The question a strong, thrifty seeker would ask now, from the view alone. */
export function suggestedQuestion(
  idx: TimetableIndex,
  view: SoloView,
  t: number,
  kinds?: readonly Question["kind"][],
  cands: readonly number[] = view.candidates,
): { q: MapQuestion; ctx: AskContext } | null {
  if (cands.length < 2) return null;
  const origin = questionOrigin(view.seeker, t, idx);
  if (!kinds) {
    const pick = thriftyQuestion(idx.ds, cands, origin, view.thermometer, view.asked, t, 0);
    return pick ? { q: pick.q, ctx: pick.ctx } : null;
  }
  // The same thrifty chooser, over the questions this round shows.
  const closed = closedQuestions(view.asked);
  const pool = questionPool(idx.ds, origin, view.thermometer).filter(
    (x) => kinds.includes(x.q.kind) && !closed.has(questionKey(x.q)),
  );
  return chooseQuestion(idx.ds, cands, pool, view.asked, t, "thrifty", QUESTION_GAP_SECONDS);
}

const stationName = (idx: TimetableIndex, station: number) => {
  const c = idx.ds.stations[station]?.complex;
  return c === undefined ? "" : complexLabel(idx.ds, c);
};

/** "the 6 to Pelham Bay Park": a trip as the board says it. */
function tripText(idx: TimetableIndex, trip: number): string {
  const tr = idx.ds.trips[trip];
  const route = tr ? idx.ds.routes[tr.route] : undefined;
  if (!tr || !route) return "a train";
  const last = tr.stops[tr.stops.length - 1] as number;
  // The board's own words: a destination, not a station you're going to, so no lines.
  return `the ${route.display ?? route.letter} to ${displayName(idx.ds.stations[last]?.name ?? "")}`;
}

/**
 * Where to ride: the station it was already heading for while that's still possible (a
 * cold-play tester was sent back and forth as the middle shifted after each answer);
 * otherwise, with few left, the nearest one to check, and with many, the one nearest the
 * middle of what's left. Never where you stand.
 */
function rideTarget(
  idx: TimetableIndex,
  possible: readonly number[],
  here: number | null,
  from: { lat: number; lon: number },
  held: number | undefined,
): number | null {
  const others = possible.filter((c) => c !== here);
  if (others.length === 0) return null;
  if (held !== undefined && others.includes(held)) return held;
  if (others.length > CHECK_NEAREST_AT) return nearestToCentre(idx.ds, others).complex;
  let best = others[0] as number;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of others) {
    const p = idx.ds.complexes[c];
    if (!p) continue;
    const d = distanceMeters(p, from);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/**
 * The travel half of a move: which train, or which stop, toward the stations still
 * possible. Null when there's nothing useful to do but wait.
 */
function rideMove(
  input: NextMoveInput,
  possible: readonly number[],
  lead: string,
): NextMove | null {
  const { idx, view, t, tab } = input;
  const { ds } = idx;
  const s = resolve(view.seeker, t, idx);
  const here = s.kind === "platform" ? (ds.stations[s.station]?.complex ?? null) : null;
  const from = questionOrigin(view.seeker, t, idx);
  const goal = rideTarget(idx, possible, here, from, input.hold?.goal);
  if (goal === null) return null;
  const targets = ds.complexes[goal]?.stations ?? [];
  const goalName = complexLabel(ds, goal);
  const one = possible.length === 1;
  // Say why: with few left it's going to check the nearest one, so name it.
  const toward = one
    ? goalName
    : possible.length <= CHECK_NEAREST_AT
      ? `${goalName}, the nearest of the ${possible.length} left`
      : "the stations still possible";
  if (s.kind === "platform") {
    const answers = view.asked.filter(isAnswered).length;
    const held =
      input.hold && input.hold.station === s.station && input.hold.answers === answers
        ? input.hold
        : null;
    const heldTrip = held?.trip !== undefined ? ds.trips[held.trip] : undefined;
    const heldAt = heldTrip ? heldTrip.stops.indexOf(s.station) : -1;
    const keepTrip = heldTrip && heldAt >= 0 && (heldTrip.dep[heldAt] as number) >= t;
    const keepTransfer =
      held?.transfer !== undefined &&
      (idx.transfersFrom[s.station] ?? []).some((x) => x.to === held.transfer);
    const plan =
      keepTrip || keepTransfer ? null : planFromPlatform(idx, s.station, t, view.seekEnd, targets);
    const first = keepTrip
      ? { type: "board" as const, trip: held?.trip as number, stop: heldAt }
      : keepTransfer
        ? { type: "transfer" as const, to: held?.transfer as number }
        : plan?.intents[0];
    if (!first) return null;
    if (first.type === "transfer") {
      // Most platforms in a complex share its name, so name the lines, as the board does.
      const to = ds.stations[first.to];
      const from = ds.stations[s.station];
      const named = to && from && displayName(to.name) !== displayName(from.name);
      const lines = `${to?.routes.join(" ") ?? ""} platform`;
      const where = named ? `${lines} at ${displayName(to.name)}` : lines;
      return {
        line: `${lead}Change to the ${where}, toward ${toward}.`,
        target: tab !== "travel" ? { kind: "travelTab" } : { kind: "transfer", to: first.to },
        hold: { station: s.station, answers, transfer: first.to, goal },
      };
    }
    if (first.type !== "board") return null;
    const trip = ds.trips[first.trip];
    if (!trip) return null;
    return {
      line: `${lead}Ride toward ${toward}: ${tripText(idx, first.trip)}.`,
      target:
        tab !== "travel"
          ? { kind: "travelTab" }
          : { kind: "board", route: trip.route, dir: trip.dir },
      hold: { station: s.station, answers, trip: first.trip, goal },
    };
  }
  if (s.kind === "train") {
    // A train that calls at stations still possible: get off at the first of them. Simple
    // to follow, and Not here checks it (a tester saw "this train heads away" on a train
    // with 4 still possible ahead).
    const tr = ds.trips[s.trip];
    if (tr) {
      const leaving = t < (tr.dep[s.from] as number);
      const start = leaving ? s.from + 1 : Math.max(s.from + 1, stopAhead(tr, t));
      for (let k = start; k < tr.stops.length; k++) {
        const c = ds.stations[tr.stops[k] as number]?.complex;
        if (c === undefined || !possible.includes(c)) continue;
        const stop = stationName(idx, tr.stops[k] as number);
        if (s.to === k)
          return {
            line: `${lead}Stay on to ${stop}, a station still possible.`,
            target: { kind: "none" },
            hold: { station: -1, answers: -1, goal: c },
          };
        return {
          line: `${lead}Get off at ${stop}, the first station still possible on this train.`,
          target: tab !== "travel" ? { kind: "travelTab" } : { kind: "stop", stop: k },
          hold: { station: -1, answers: -1, goal: c },
        };
      }
    }
    const intents = planOnTrain(idx, s, t, view.seekEnd, targets);
    if (intents[0]?.type === "cancelBoard") {
      return {
        line: `${lead}This train heads away from the stations still possible. Stay on the platform.`,
        target: tab !== "travel" ? { kind: "travelTab" } : { kind: "stayOff" },
        hold: { station: -1, answers: -1, goal },
      };
    }
    const off = intents.find((i) => i.type === "alightAt");
    const trip = ds.trips[s.trip];
    if (off && off.type === "alightAt" && trip) {
      const stop = stationName(idx, trip.stops[off.stop] as number);
      return {
        line: `${lead}Get off at ${stop}${
          one
            ? ds.stations[trip.stops[off.stop] as number]?.complex === goal
              ? ", the last one left"
              : `, for ${goalName}`
            : ", nearer the stations still possible"
        }.`,
        target: tab !== "travel" ? { kind: "travelTab" } : { kind: "stop", stop: off.stop },
        hold: { station: -1, answers: -1, goal },
      };
    }
    if (trip && intents.length === 0) {
      const stop = stationName(idx, trip.stops[s.to] as number);
      return {
        line: `${lead}Stay on to ${stop}.`,
        target: { kind: "none" },
        hold: { station: -1, answers: -1, goal },
      };
    }
  }
  return null;
}

/** The first stop the train hasn't reached yet. */
function stopAhead(tr: { arr: readonly number[] }, t: number): number {
  let k = 0;
  while (k < tr.arr.length && (tr.arr[k] as number) <= t) k++;
  return k;
}

/** The move for this moment. Null on the street and once the round is over. */
export function nextMove(input: NextMoveInput): NextMove | null {
  const { idx, view, t, tab, armed, armedReady, suggest } = input;
  if (view.result) return null;
  const s = resolve(view.seeker, t, idx);
  if (s.kind === "street") return null;
  const possible = stillPossible(view, input.notHere ?? []);
  const n = possible.length;
  // Just stood in a station that could have been theirs: say so first (notHere.ts).
  const hereComplex = s.kind === "platform" ? idx.ds.stations[s.station]?.complex : undefined;
  // Said for the station just checked, until you ask from there or a few minutes pass;
  // not again after changing platform there (a tester heard it twice).
  const just = input.justChecked;
  const notHere =
    just &&
    hereComplex === just.complex &&
    t - just.at < 5 * 60 &&
    !view.asked.some((a) => a.at >= just.at)
      ? `Not here. ${n} ${n === 1 ? "station" : "stations"} left. `
      : "";

  // Just off the train at a station that could be theirs: the round ends now if it is.
  if (
    view.stationOnly &&
    s.kind === "platform" &&
    hereComplex !== undefined &&
    possible.includes(hereComplex) &&
    t - s.since < NOT_HERE_AFTER_SECONDS
  ) {
    return { line: "Checking this station…", target: { kind: "none" } };
  }
  if (answerPending(view, t)) {
    return { line: "Your answer lands in a few seconds. Watch the map.", target: { kind: "none" } };
  }
  if (s.kind === "walking") {
    const dest = s.dest.kind === "platform" ? idx.ds.stations[s.dest.station] : undefined;
    const fromName = displayName(idx.ds.complexes[s.fromComplex]?.name ?? "");
    const to = !dest
      ? ""
      : displayName(dest.name) === fromName
        ? `${dest.routes.join(" ")} platform`
        : `${displayName(dest.name)} platform`;
    return { line: to ? `Walking to the ${to}.` : "Walking.", target: { kind: "none" } };
  }
  const ride = input.ride ?? null;
  const rideName = ride ? complexLabel(idx.ds, ride.dest) : "";
  // Riding there says where and when; the moves are made for you.
  const riding =
    ride?.riding && ride.arrive !== null
      ? `Riding to ${rideName}, there at ${clockText(ride.arrive)}.`
      : null;
  if (n === 1) {
    const lead = notHere ? "Not here. One station left. " : "One station left. ";
    if (riding) return { line: `${lead}${riding}`, target: { kind: "none" } };
    const ride = rideMove(input, possible, lead);
    return ride ?? { line: `${lead}Go there.`, target: { kind: "none" } };
  }
  if (armed && armedReady) {
    return {
      line: `${notHere}Press Ask at the foot of the panel to send it.`,
      target: tab === "ask" ? { kind: "askButton" } : { kind: "askTab" },
    };
  }
  // A station chosen, not yet ridden to: the button at the foot, as Ask is for a question.
  if (ride && !ride.riding) {
    return ride.arrive === null
      ? {
          line: `${notHere}No train gets to ${rideName} before the round ends.`,
          target: { kind: "none" },
        }
      : {
          line: `${notHere}Press Ride there at the foot of the panel to go to ${rideName}.`,
          target: { kind: "rideButton" },
        };
  }
  if (anyReady(view.asked, t)) {
    const line =
      view.asked.length === 0
        ? `${notHere}Ask a question to rule stations out.`
        : `${notHere || `${n} stations left. `}Ask another question to rule more out.`;
    if (tab !== "ask") return { line, target: { kind: "askTab" } };
    const pick = suggest
      ? suggestedQuestion(idx, view, t, input.firstRound ? SIMPLE_KINDS : undefined, possible)
      : null;
    return { line, target: pick ? { kind: "question", q: pick.q } : { kind: "none" } };
  }
  const next = `${notHere}Next question at ${clockText(nextReadyAt(view.asked, t))}. `;
  if (riding) return { line: `${next}${riding}`, target: { kind: "none" } };
  return (
    rideMove(input, possible, next) ?? {
      line:
        s.kind === "train"
          ? `${next}Stay on, or get off at any stop.`
          : `${next}Wait here, or ride on.`,
      target: { kind: "none" },
    }
  );
}

/** What just happened, pinned above the result: "You found the hider at Wall St." */
export function endLineText(view: Pick<SoloView, "result">, hiderName: string): string {
  const kind = view.result?.kind;
  const at = hiderName ? ` at ${hiderName}` : "";
  if (kind === "found") return `You found the hider${at}. Your result is below.`;
  if (kind === "gaveUp") return `You gave up. The hider was${at}.`;
  return `Time's up. The hider was${at}. Your result is below.`;
}
