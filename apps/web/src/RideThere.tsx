/**
 * Ride there on screen (ride.ts): the journey to the station you tapped, at the top of the
 * Travel tab; Ride there (and Stop) at the foot of the panel; and the driver that makes
 * each move while you ride.
 */
import { type HiderView, type Leg, resolve, type SoloView } from "@subway-seek/engine";
import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { hhmm } from "./ask.ts";
import { useGame, useGamePick, type World } from "./game.ts";
import { isHider } from "./hide.ts";
import { useSheet } from "./layout.ts";
import { useNextTarget } from "./NextMove.tsx";
import { complexLabel, displayName } from "./names.ts";
import { stillPossible, useNotHereList } from "./notHere.ts";
import { ridePlanFor, rideStep, useRide } from "./ride.ts";
import { routesFor } from "./routes.ts";
import { Bullets, Button, RouteBullet, Rule, WainscotText } from "./ui/vocab.tsx";

/** Choose where to ride: the journey shows on Travel, and the sheet opens to show it. */
export function pickStation(complex: number) {
  const view = useGame.getState().view;
  if (!view || isHider(view) || view.result) return;
  useRide.getState().pick(complex);
  useGame.getState().setTab("travel");
  useSheet.getState().setSheet("open");
}

const changesText = (n: number) => (n === 0 ? "no changes" : n === 1 ? "1 change" : `${n} changes`);

function LegRow({ world, leg, now }: { world: World; leg: Leg; now: boolean }) {
  const { ds } = world;
  if (leg.kind === "walk") {
    const from = ds.stations[leg.from];
    const to = ds.stations[leg.to];
    const named = to && from && displayName(to.name) !== displayName(from.name);
    return (
      <li className={now ? "now" : undefined}>
        <span className="sc-ride-walk" aria-hidden="true" />
        <span>
          Walk to the {to?.routes.join(" ")} platform{named ? ` at ${displayName(to.name)}` : ""}
          <small>{Math.max(1, Math.ceil(leg.seconds / 60))} min on foot</small>
        </span>
      </li>
    );
  }
  const trip = ds.trips[leg.trip];
  const route = trip ? world.ds.routes[trip.route] : undefined;
  const last = trip ? ds.stations[trip.stops[trip.stops.length - 1] as number] : undefined;
  const off = trip ? ds.stations[trip.stops[leg.to] as number] : undefined;
  const stops = leg.to - leg.from;
  return (
    <li className={now ? "now" : undefined}>
      {route ? <RouteBullet route={route} size={20} /> : <span />}
      <span>
        Toward {displayName(last?.name ?? "")}
        <small>
          {stops} {stops === 1 ? "stop" : "stops"}, off at{" "}
          {off ? complexLabel(ds, off.complex) : "?"} at {hhmm(leg.arr)}
        </small>
      </span>
    </li>
  );
}

/** The journey to the station you chose, at the top of the Travel tab. */
export function RideCard({ world, view, t }: { world: World; view: SoloView; t: number }) {
  const { dest, riding, stopped, pick } = useRide(
    useShallow((s) => ({ dest: s.dest, riding: s.riding, stopped: s.stopped, pick: s.pick })),
  );
  const notHere = useNotHereList(view);
  if (dest === null || view.result) return null;
  const cx = world.ds.complexes[dest];
  if (!cx) return null;
  const plan = ridePlanFor(world.idx, view, t, dest);
  const s = resolve(view.seeker, t, world.idx);
  const possible = stillPossible(view, notHere).includes(dest);
  // The ride you're on, marked in the list.
  const onTrip =
    s.kind === "train" && t >= (world.ds.trips[s.trip]?.dep[s.from] ?? 0) ? s.trip : -1;
  return (
    <section className="sc-ride" aria-label="Ride there">
      <div className="sc-ride-head">
        <Rule>{riding ? "Riding there" : "Ride there"}</Rule>
        <button
          type="button"
          className="sc-ride-close sc-focus"
          aria-label="Close Ride there"
          onClick={() => pick(null)}
        >
          ×
        </button>
      </div>
      <p className="sc-ride-name">
        <span className={possible ? "sc-poss" : "sc-poss light"} aria-hidden="true" />
        <b>{complexLabel(world.ds, dest)}</b>
        <Bullets routes={routesFor(world, cx.routes)} size={16} />
      </p>
      <p className="sc-ride-status">{possible ? "Still possible" : "Ruled out"}</p>
      {plan === null ? (
        <p className="sc-ride-sum">No train gets there before the round ends.</p>
      ) : plan.legs.length === 0 ? (
        <p className="sc-ride-sum">You're here.</p>
      ) : (
        <>
          <p className="sc-ride-sum">
            <b>There at {hhmm(plan.arrive)}</b> · {Math.max(1, Math.ceil((plan.arrive - t) / 60))}{" "}
            min · {changesText(plan.changes)}
          </p>
          <ol className="sc-ride-legs">
            {plan.downInto !== null && (
              <li>
                <span className="sc-ride-walk" aria-hidden="true" />
                <span>Back down into the station</span>
              </li>
            )}
            {plan.legs.map((leg) => (
              <LegRow
                key={`${leg.kind}|${leg.from}|${leg.to}|${leg.kind === "ride" ? leg.trip : ""}`}
                world={world}
                leg={leg}
                now={leg.kind === "ride" && leg.trip === onTrip}
              />
            ))}
          </ol>
        </>
      )}
      {stopped && <p className="sc-ride-stopped">{stopped}</p>}
      {!riding && !stopped && plan !== null && plan.legs.length > 0 && (
        <p className="sc-ride-note">
          Ride there makes each move for you. Any move of your own takes over.
        </p>
      )}
    </section>
  );
}

/**
 * The foot of the panel while a station is chosen: Ride there, or Stop while riding. Null
 * when nothing is chosen or you're already there, so the usual action shows.
 */
export function RideAction({ world, view, t }: { world: World; view: SoloView; t: number }) {
  const { dest, riding, start, stop } = useRide(
    useShallow((s) => ({ dest: s.dest, riding: s.riding, start: s.start, stop: s.stop })),
  );
  const { busy } = useGamePick("busy");
  const target = useNextTarget();
  if (dest === null || view.result) return null;
  const plan = ridePlanFor(world.idx, view, t, dest);
  if (plan && plan.legs.length === 0) return null;
  const name = complexLabel(world.ds, dest);
  if (riding)
    return (
      <>
        <Button onClick={() => stop()}>Stop riding there</Button>
        <WainscotText>{plan ? `${name} at ${hhmm(plan.arrive)}` : name}</WainscotText>
      </>
    );
  return (
    <>
      <Button
        kind="ink"
        next={target.kind === "rideButton"}
        disabled={busy || plan === null}
        onClick={() => {
          start();
          // Follow your dot as it rides.
          useGame.getState().setFollow(true);
        }}
      >
        Ride there
      </Button>
      <WainscotText>
        {plan ? `${name}, there at ${hhmm(plan.arrive)}` : "No train gets there in time."}
      </WainscotText>
    </>
  );
}

/** Whether the foot of the panel shows Ride there now (RideAction). */
export function useRideShown(
  world: World | null,
  view: SoloView | HiderView | null,
  t: number | null,
) {
  const dest = useRide((s) => s.dest);
  if (dest === null || !world || !view || isHider(view) || view.result || t === null) return false;
  const plan = ridePlanFor(world.idx, view, t, dest);
  return !(plan && plan.legs.length === 0);
}

/**
 * While riding there: each move when it's due. One at a time, never while another is on
 * its way, and the round's end or a new round stops it.
 */
export function useRideDriver(
  world: World | null,
  view: SoloView | HiderView | null,
  t: number | null,
) {
  const { dest, riding } = useRide(useShallow((s) => ({ dest: s.dest, riding: s.riding })));
  const { busy } = useGamePick("busy");
  useEffect(() => {
    if (!riding || dest === null || !world || !view || t === null || isHider(view)) return;
    const ride = useRide.getState();
    if (view.result) return ride.clear();
    if (busy) return;
    const step = rideStep(world.idx, view, t, dest);
    if (step.kind === "there") return ride.pick(null);
    if (step.kind === "none")
      return ride.stop(`No train gets to ${complexLabel(world.ds, dest)} before the round ends.`);
    if (step.kind !== "send") return;
    if (ride.moved(t)) useGame.getState().send(step.intent, { ride: true });
  }, [riding, dest, world, view, t, busy]);
}
