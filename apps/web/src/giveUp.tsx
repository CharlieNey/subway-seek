/**
 * Give up, as a quiet link: under the numbers on a computer, and on a phone at the foot of
 * the Answers tab (the tab row had no room once Answers joined it, 2026-11-28).
 */
import type { SoloView } from "@subway-seek/engine";
import { useGamePick } from "./game.ts";

export function useGiveUp(view: SoloView) {
  const { send, alreadyPlayed, busy } = useGamePick("send", "alreadyPlayed", "busy");
  const giveUp = () => {
    const ask = view.daily
      ? `Give up and see where the hider was?${alreadyPlayed ? "" : " Today counts as not found."}`
      : "Give up and see where the hider was?";
    if (window.confirm(ask)) send({ type: "giveUp" });
  };
  return { giveUp, busy };
}

export function GiveUpLink({ view, className }: { view: SoloView; className?: string }) {
  const { giveUp, busy } = useGiveUp(view);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={giveUp}
      className={
        className ??
        "sc-focus whitespace-nowrap text-[12.5px] text-ink-2 underline decoration-grout underline-offset-2 hover:text-ink"
      }
    >
      Give up
    </button>
  );
}
