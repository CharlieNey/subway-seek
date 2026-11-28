/**
 * Ride there (DESIGN.md, Interaction: Ride there; Charlie, 2026-11-28). Tap a station and
 * see the fastest journey to it; one press rides it. The rules don't change: this presses
 * Board, Get off and Walk for you, each at the moment you'd press it, planned by the same
 * route planner the bots use (seekerBot.ts) over the public timetable. So someone who
 * doesn't know the subway can play by choosing where to go.
 *
 * Blind to the hider: it reads only where you are, the curses on you and the station you
 * chose, all of which the seeker's view already holds.
 */
import {
  type ActiveCurse,
  arrivalOf,
  ENTER_SECONDS,
  earliestJourney,
  type Leg,
  type OnPlatform,
  type OnStreet,
  type OnTrain,
  planFromStreet,
  planWrongWay,
  resolve,
  type SoloView,
  streetPoint,
  type TimetableIndex,
  type Transit,
  type TransitIntent,
  walkSeconds,
} from "@subway-seek/engine";
import { create } from "zustand";

/**
 * Plans start this many game-seconds ahead, and a move waits this long after you arrive:
 * the server settles each move on its own clock, half a game-second or so behind or ahead.
 */
export const RIDE_MARGIN_SECONDS = 3;

/**
 * A walk after a ride sets off this long after the train gets in, in every plan: the move
 * that starts it lands a few seconds late, and a plan that counted on the very second
 * missed its next train (a 3-second walk to the F, in the tests).
 */
export const RIDE_SLACK_SECONDS = 10;

/** More moves than this in a game-minute, and Ride there stops: something keeps refusing. */
const MOVES_PER_MINUTE = 8;
/** Refused this many times in a row, it stops and says why. */
const REFUSALS = 3;

export interface RidePlan {
  /** Rides and walks in order, from where you'll start them. Empty: you're there. */
  legs: Leg[];
  /** When the journey reaches the station. */
  arrive: number;
  /** Changes of train. */
  changes: number;
  /** From the street: the station you go back down into first. */
  downInto: number | null;
}

/**
 * The fastest journey from a platform, by trains you can make: one you didn't come in on,
 * running the other way, needs the platform change (the board's rule in transit.ts).
 */
function fromPlatform(
  idx: TimetableIndex,
  s: OnPlatform,
  t: number,
  tMax: number,
  targets: readonly number[],
  margin = RIDE_MARGIN_SECONDS,
): Leg[] | null {
  const t0 = t + margin;
  const legs = earliestJourney(idx, s.station, t0, tMax, targets, true, RIDE_SLACK_SECONDS);
  const first = legs?.[0];
  if (!legs || first?.kind !== "ride" || s.arrivedDir === null) return legs;
  const ready = s.since + (idx.selfTransfer[s.station] ?? 0);
  if (idx.ds.trips[first.trip]?.dir === s.arrivedDir || first.dep >= ready) return legs;
  return earliestJourney(
    idx,
    s.station,
    Math.max(t0, ready),
    tMax,
    targets,
    true,
    RIDE_SLACK_SECONDS,
  );
}

/**
 * On a moving train: the fastest journey on from the next stop, staying on or changing
 * there (with the time a change takes). `alight`: where to get off for it.
 */
function onTrain(
  idx: TimetableIndex,
  s: OnTrain,
  t: number,
  tMax: number,
  targets: readonly number[],
): { legs: Leg[]; alight: number } | null {
  const trip = idx.ds.trips[s.trip];
  const k = stopAhead(idx, s, t);
  if (!trip || k === null) return null;
  // The same until the next stop: worked out once per stop, not four times a second.
  const key = `${s.trip}|${s.from}|${k}|${tMax}|${targets.join()}`;
  if (trainMemo?.idx === idx && trainMemo.key === key) return trainMemo.out;
  const out = onTrainFrom(idx, s, trip, k, tMax, targets);
  trainMemo = { idx, key, out };
  return out;
}
let trainMemo: {
  idx: TimetableIndex;
  key: string;
  out: { legs: Leg[]; alight: number } | null;
} | null = null;

function onTrainFrom(
  idx: TimetableIndex,
  s: OnTrain,
  trip: NonNullable<TimetableIndex["ds"]["trips"][number]>,
  k: number,
  tMax: number,
  targets: readonly number[],
): { legs: Leg[]; alight: number } | null {
  const after = earliestJourney(
    idx,
    trip.stops[k] as number,
    trip.arr[k] as number,
    tMax,
    targets,
    true,
    RIDE_SLACK_SECONDS,
    { trip: s.trip, stop: k },
  );
  if (!after) return null;
  const first = after[0];
  const dep = trip.dep[s.from] as number;
  // Staying on past the next stop is the same ride, just further.
  if (first?.kind === "ride" && first.trip === s.trip)
    return { legs: [{ ...first, from: s.from, dep }, ...after.slice(1)], alight: first.to };
  const ride: Leg = {
    kind: "ride",
    trip: s.trip,
    from: s.from,
    to: k,
    dep,
    arr: trip.arr[k] as number,
  };
  return { legs: [ride, ...after], alight: k };
}

/** The first stop a moving train hasn't reached yet, or null at the end of the line. */
function stopAhead(idx: TimetableIndex, s: OnTrain, t: number): number | null {
  const trip = idx.ds.trips[s.trip];
  if (!trip) return null;
  for (let k = s.from + 1; k < trip.stops.length; k++) if ((trip.arr[k] as number) > t) return k;
  return null;
}

function fromStreet(
  idx: TimetableIndex,
  s: OnStreet,
  t: number,
  tMax: number,
  targets: readonly number[],
): { legs: Leg[]; t0: number; downInto: number } | null {
  const complex = idx.ds.complexes[s.complex];
  if (!complex) return null;
  const here = streetPoint(s, idx);
  const back = Math.min(...complex.exits.map(([lat, lon]) => walkSeconds(here, { lat, lon })));
  let best: { legs: Leg[]; t0: number; downInto: number } | null = null;
  for (const station of complex.stations) {
    const t0 = t + back + ENTER_SECONDS;
    const legs = earliestJourney(idx, station, t0, tMax, targets, true, RIDE_SLACK_SECONDS);
    if (legs && (!best || arrivalOf(legs, t0) < arrivalOf(best.legs, best.t0)))
      best = { legs, t0, downInto: station };
  }
  return best;
}

/** The complex you're standing in (platform or street), if you're standing. */
export function standingIn(idx: TimetableIndex, s: Transit): number | null {
  if (s.kind === "platform") return idx.ds.stations[s.station]?.complex ?? null;
  if (s.kind === "street") return s.complex;
  return null;
}

function summary(legs: Leg[], t0: number, downInto: number | null = null): RidePlan {
  return {
    legs,
    arrive: arrivalOf(legs, t0),
    changes: Math.max(0, legs.filter((l) => l.kind === "ride").length - 1),
    downInto,
  };
}

/**
 * The fastest journey from where you are at t to the complex, as you'd see it: on a train,
 * the ride you're on comes first. Null when nothing gets there by `tMax`.
 */
export function planRide(
  idx: TimetableIndex,
  seeker: Transit,
  t: number,
  tMax: number,
  complex: number,
): RidePlan | null {
  const { ds } = idx;
  const s = resolve(seeker, t, idx);
  if (standingIn(idx, s) === complex) return summary([], t);
  const targets = ds.complexes[complex]?.stations ?? [];
  if (targets.length === 0) return null;
  switch (s.kind) {
    case "platform": {
      const legs = fromPlatform(idx, s, t, tMax, targets);
      return legs ? summary(legs, t) : null;
    }
    case "walking": {
      const at = Math.max(t, s.end);
      if (s.dest.kind === "street") {
        const st = fromStreet(idx, s.dest, at, tMax, targets);
        return st ? summary(st.legs, st.t0, st.downInto) : null;
      }
      if (ds.stations[s.dest.station]?.complex === complex) return summary([], at);
      const legs = fromPlatform(idx, s.dest, at, tMax, targets);
      return legs ? summary(legs, at) : null;
    }
    case "street": {
      const st = fromStreet(idx, s, t, tMax, targets);
      return st ? summary(st.legs, st.t0, st.downInto) : null;
    }
    case "train": {
      const trip = ds.trips[s.trip];
      if (!trip) return null;
      // Aboard a train that hasn't left: plan from its platform, this train or another.
      if (t < (trip.dep[s.from] as number)) {
        const legs = fromPlatform(idx, s.boardedFrom, t, tMax, targets, 0);
        return legs ? summary(legs, t) : null;
      }
      const on = onTrain(idx, s, t, tMax, targets);
      return on ? summary(on.legs, t) : null;
    }
  }
}

export type RideStep =
  /** You're standing in it. */
  | { kind: "there" }
  /** Nothing to press now: riding, walking, or a moment after arriving. */
  | { kind: "wait" }
  | { kind: "send"; intent: TransitIntent }
  /** Nothing gets there before the round ends. */
  | { kind: "none" }
  /** A Tourist curse says where to go: Ride there waits until it's done. */
  | { kind: "paused" };

/** What Ride there presses now, if anything, to reach the complex. */
export function rideStep(
  idx: TimetableIndex,
  view: SoloView,
  t: number,
  complex: number,
): RideStep {
  const { ds } = idx;
  const s = resolve(view.seeker, t, idx);
  if (standingIn(idx, s) === complex) return { kind: "there" };
  if (view.curses.some((c) => c.card === "tourist")) return { kind: "paused" };
  const targets = ds.complexes[complex]?.stations ?? [];
  const tMax = view.seekEnd;
  const wrongWay = view.curses.find(
    (c): c is Extract<ActiveCurse, { card: "wrongWay" }> => c.card === "wrongWay",
  );
  const send = (intent: TransitIntent | undefined): RideStep =>
    intent ? { kind: "send", intent } : { kind: "none" };
  switch (s.kind) {
    case "walking":
      return { kind: "wait" };
    case "street":
      return send(planFromStreet(idx, s, t, tMax, targets)?.intents[0]);
    case "platform": {
      // The server settles an arrival on its own clock: move a moment after, not on the dot.
      if (t < s.since + RIDE_MARGIN_SECONDS) return { kind: "wait" };
      if (wrongWay)
        return send(
          planWrongWay(idx, s, t + RIDE_MARGIN_SECONDS, tMax, targets, wrongWay.dir)?.intents[0],
        );
      const first = fromPlatform(idx, s, t, tMax, targets)?.[0];
      if (!first) return { kind: "none" };
      return send(
        first.kind === "walk"
          ? { type: "transfer", to: first.to }
          : { type: "board", trip: first.trip, stop: first.from },
      );
    }
    case "train": {
      const trip = ds.trips[s.trip];
      if (!trip) return { kind: "wait" };
      if (t < (trip.dep[s.from] as number)) {
        // Under Wrong way the train was chosen for its direction: only set where to get off.
        if (wrongWay) {
          const [on, off] =
            planWrongWay(idx, s.boardedFrom, t, tMax, targets, wrongWay.dir)?.intents ?? [];
          return on?.type === "board" && on.trip === s.trip && off?.type === "alightAt"
            ? off.stop === s.to
              ? { kind: "wait" }
              : { kind: "send", intent: off }
            : { kind: "wait" };
        }
        // Just boarded (Board, then where to get off), or the plan moved to another train.
        // Aboard already, so this train counts however soon it leaves.
        const first = fromPlatform(idx, s.boardedFrom, t, tMax, targets, 0)?.[0];
        if (!first) return { kind: "wait" };
        if (first.kind === "ride" && first.trip === s.trip)
          return first.to === s.to
            ? { kind: "wait" }
            : { kind: "send", intent: { type: "alightAt", stop: first.to } };
        return { kind: "send", intent: { type: "cancelBoard" } };
      }
      const on = onTrain(idx, s, t, tMax, targets);
      return !on || on.alight === s.to
        ? { kind: "wait" }
        : { kind: "send", intent: { type: "alightAt", stop: on.alight } };
    }
  }
}

/** A plan per moment: the card and the map ask for the same one many times a second. */
let cached: { key: string; view: SoloView; plan: RidePlan | null } | null = null;
export function ridePlanFor(
  idx: TimetableIndex,
  view: SoloView,
  t: number,
  complex: number,
): RidePlan | null {
  const s = resolve(view.seeker, t, idx);
  const key = `${complex}|${Math.floor(t / 15)}|${JSON.stringify(s)}`;
  if (cached && cached.view === view && cached.key === key) return cached.plan;
  const plan = planRide(idx, view.seeker, t, view.seekEnd, complex);
  cached = { key, view, plan };
  return plan;
}

interface RideStore {
  /** The station (complex) chosen: its journey shows, and Ride there waits to be pressed. */
  dest: number | null;
  /** Riding there: each move is made for you until you arrive. */
  riding: boolean;
  /** Why it stopped by itself, until another station is chosen. */
  stopped: string | null;
  /** Game times of the moves it made, to stop a loop (MOVES_PER_MINUTE). */
  moves: number[];
  refusals: number;
  pick: (complex: number | null) => void;
  start: () => void;
  stop: (why?: string | null) => void;
  /** A move of its own went through, or was refused: refused too often, it stops. */
  moved: (t: number) => boolean;
  refused: (error: string) => string | null;
  accepted: () => void;
  clear: () => void;
}

export const useRide = create<RideStore>((set, get) => ({
  dest: null,
  riding: false,
  stopped: null,
  moves: [],
  refusals: 0,
  pick: (dest) => set({ dest, riding: false, stopped: null, moves: [], refusals: 0 }),
  start: () => set({ riding: get().dest !== null, stopped: null, moves: [], refusals: 0 }),
  stop: (why = null) => set({ riding: false, stopped: why }),
  moved: (t) => {
    const moves = [...get().moves.filter((m) => t - m < 60), t];
    if (moves.length > MOVES_PER_MINUTE) {
      set({ riding: false, stopped: "Ride there stopped: it kept changing its plan." });
      return false;
    }
    set({ moves });
    return true;
  },
  refused: (error) => {
    const refusals = get().refusals + 1;
    if (refusals < REFUSALS) {
      set({ refusals });
      return null;
    }
    const why = `Ride there stopped: ${error}`;
    set({ riding: false, stopped: why, refusals: 0 });
    return why;
  },
  accepted: () => {
    if (get().refusals) set({ refusals: 0 });
  },
  clear: () => set({ dest: null, riding: false, stopped: null, moves: [], refusals: 0 }),
}));

/** The intents that move you: one of your own takes over from Ride there. */
export const MOVES: ReadonlySet<string> = new Set([
  "board",
  "cancelBoard",
  "alightAt",
  "transfer",
  "exit",
  "enter",
  "walkTo",
]);

if (import.meta.env.DEV && typeof window !== "undefined")
  (window as unknown as { __ride: typeof useRide }).__ride = useRide;
