import { loadDataset } from "@subway-seek/data/node";
import {
  advanceSolo,
  applySoloIntent,
  buildIndex,
  createSoloRound,
  hashString,
  resolve,
  type SoloRound,
  seededRandom,
  soloView,
  stationOnly,
  type TimetableIndex,
} from "@subway-seek/engine";
import { beforeAll, describe, expect, it } from "vitest";
import { planRide, rideStep, standingIn } from "./ride.ts";

let idx: TimetableIndex;
beforeAll(() => {
  idx = buildIndex(loadDataset());
});

const TEN = 10 * 3600;

function round(seed: string, hubId = "127"): SoloRound {
  const hub = idx.ds.stations.findIndex((s) => s.id === hubId);
  return stationOnly(
    createSoloRound(idx, {
      hub,
      hideStart: TEN,
      random: seededRandom(hashString(seed)),
      difficulty: "easy",
    }),
  );
}

const complexOf = (id: string) => {
  const s = idx.ds.stations.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s.complex;
};

/**
 * Ride there as the client runs it, against the engine as the server runs it: a check
 * every 1.5 game-seconds (4 a second at 6×), a move when it says so. Every move has to be
 * accepted.
 */
function rideTo(r: SoloRound, from: number, dest: number, until = r.seekEnd) {
  let t = from;
  const refused: string[] = [];
  let moves = 0;
  for (; t < until; t += 1.5) {
    r = advanceSolo(r, t, idx);
    // Passing through the hider's station ends a round that ends at the station.
    if (r.result) return { r, t, step: { kind: "found" as const }, refused, moves };
    const step = rideStep(idx, soloView(r, t, idx), t, dest);
    if (step.kind === "there" || step.kind === "none") return { r, t, step, refused, moves };
    if (step.kind !== "send") continue;
    // The message lands a little later, on the server's clock.
    const res = applySoloIntent(r, step.intent, t + 0.5, idx);
    moves++;
    if (res.ok) r = res.round;
    else refused.push(`${step.intent.type}: ${res.error}`);
  }
  return { r, t, step: null, refused, moves };
}

describe("Ride there", () => {
  it("plans from the start and gets there when it said, every move accepted", () => {
    // From Times Sq: uptown on the 1, a change to Queens, and out to Brooklyn.
    for (const [seed, to] of [
      ["a", "120"], // 96 St (1 2 3)
      ["b", "G14"], // Jackson Hts–Roosevelt Av
      ["c", "D26"], // Prospect Park
      ["d", "A34"], // Canal St (A C E)
    ] as const) {
      const r = round(seed);
      const t0 = r.seekStart;
      const dest = complexOf(to);
      const plan = planRide(idx, r.seeker, t0, r.seekEnd, dest);
      expect(plan, to).not.toBeNull();
      if (!plan) continue;
      expect(plan.legs.length).toBeGreaterThan(0);
      const ride = rideTo(r, t0, dest);
      expect(ride.refused, to).toEqual([]);
      expect(ride.step?.kind, to).toBe("there");
      expect(standingIn(idx, resolve(ride.r.seeker, ride.t, idx))).toBe(dest);
      // There when the plan said (the test checks every 1.5 game-seconds).
      expect(ride.t, to).toBeGreaterThanOrEqual(plan.arrive);
      expect(ride.t, to).toBeLessThan(plan.arrive + 1.5);
    }
  });

  it("gets anywhere it plans for, from any hub, exactly when it said", () => {
    const random = seededRandom(hashString("anywhere"));
    const hubs = ["127", "631", "A41", "R16", "D15", "L06"]; // Times Sq, Grand Central, Jay St, …
    let rides = 0;
    for (let i = 0; i < 24; i++) {
      const r = round(`any${i}`, hubs[i % hubs.length]);
      const dest = Math.floor(random() * idx.ds.complexes.length);
      const plan = planRide(idx, r.seeker, r.seekStart, r.seekEnd, dest);
      if (!plan || plan.legs.length === 0) continue;
      const ride = rideTo(r, r.seekStart, dest);
      const name = idx.ds.complexes[dest]?.name;
      expect(ride.refused.slice(0, 6), name).toEqual([]);
      if (ride.step?.kind === "found") continue;
      expect(ride.step?.kind, name).toBe("there");
      expect(ride.t - plan.arrive, name).toBeLessThan(1.5);
      rides++;
    }
    expect(rides).toBeGreaterThan(12);
  }, 30_000);

  it("is already there at the station you stand in", () => {
    const r = round("e");
    const here = standingIn(idx, resolve(r.seeker, r.seekStart, idx));
    expect(here).not.toBeNull();
    const view = soloView(r, r.seekStart, idx);
    expect(rideStep(idx, view, r.seekStart, here as number)).toEqual({ kind: "there" });
    expect(planRide(idx, r.seeker, r.seekStart, r.seekEnd, here as number)?.legs).toEqual([]);
  });

  it("takes over mid-ride: from a train going the other way, it still gets there", () => {
    let r = round("f");
    const t0 = r.seekStart;
    // Board the first train out, whatever it is, and let it run a few minutes.
    const s = resolve(r.seeker, t0, idx);
    if (s.kind !== "platform") throw new Error("not on a platform");
    const trip = idx.ds.trips.findIndex(
      (tr) =>
        tr.stops.slice(0, -1).includes(s.station) &&
        (tr.dep[tr.stops.indexOf(s.station)] as number) > t0 + 30,
    );
    expect(trip).toBeGreaterThanOrEqual(0);
    const res = applySoloIntent(
      r,
      { type: "board", trip, stop: idx.ds.trips[trip]?.stops.indexOf(s.station) as number },
      t0,
      idx,
    );
    if (!res.ok) throw new Error(res.error);
    r = res.round;
    const dest = complexOf("A34"); // Canal St (A C E)
    const later = t0 + 6 * 60;
    const plan = planRide(idx, r.seeker, later, r.seekEnd, dest);
    expect(plan).not.toBeNull();
    const ride = rideTo(r, later, dest);
    expect(ride.refused).toEqual([]);
    expect(ride.step?.kind).toBe("there");
  });

  it("says when nothing gets there before the round ends", () => {
    const r = round("g");
    const dest = complexOf("D26");
    const late = r.seekEnd - 60;
    expect(planRide(idx, r.seeker, late, r.seekEnd, dest)).toBeNull();
    expect(rideStep(idx, soloView(r, late, idx), late, dest).kind).toBe("none");
  });
});
