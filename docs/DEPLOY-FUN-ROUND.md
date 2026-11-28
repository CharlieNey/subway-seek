# Deploying fun round 1 and the playable round

*Written 2026-11-27; brought up to date 2026-11-28. The steps to take fun round 1 (on `main`) and the playable round (branch `playable-1`) live together, **once Charlie has played `playable-1` and says go**. Target: by **Friday 4 December**, before the first themed Saturday. Nothing here has been run. The everyday runbook is [`DEPLOY.md`](DEPLOY.md); this page covers what this deploy adds, and how to undo it.*

## What's live today, and what this adds

| | Live now (checked 2026-11-28) | After this deploy |
|---|---|---|
| Website (Cloudflare Pages, `subway-seek`) | Deployment `33d6ce93`. The dashboard lists its source as `a2c6f10`, its hash before the history rewrite; in this repo the same commit is `3a2be42` (the phone fixes) | Built from `main` after `playable-1` is merged |
| Server (Fly, `subway-seek-server`) | Release v1, image `registry.fly.io/subway-seek-server:deployment-01M8ETYPCKPG15SJ4W190D0Q7X` (built from `c747cdd`) | A new release from the same commit |

**Fun round 1** (merged to `main` on 2026-11-27): the ending (verdict, callouts, the reveal), sound, par, the daily percentile, days running, the stamp book at `/stamps`, and Outer boroughs Saturdays from 5 December. On the server: `GET /daily/scores`, daily standings, the replay flag, the 90-day match-log sweep, and the themed daily.

**The playable round** (`playable-1`; `docs/ux-first-play-2026-11-27.md`): answers at once against the bot (an engine rule, server and client; You hide unchanged), Ride there (client, with two new options in the engine's route planner), the Answers tab and the framed ruled-out stations, the next-move line, questions as sentences, Not here, the guided first round and the "Play your first round" door, plain numbers, the phone layout, labelled skip buttons, the end of a round, readable stations, cards explained. The server changes too, for answers at once: deploy both halves together (the server first, as below). Sound: the rumble starts off and the pulse on (decided 2026-11-28).

Old and new halves work with each other: an old page ignores the new fields, and a new page without `/daily/scores` shows no percentile. Deploy the server first, so the percentile works from the page's first load.

## Before you start

1. **Charlie has played `playable-1` and said go.** How to play it is in the playability report (and the README's "Run it").
2. **Merge `playable-1` into `main`** and push. From the repo root, with nothing uncommitted:

   ```sh
   git switch main && git pull --ff-only
   git merge --no-ff playable-1 -m "Merge playable-1: the playable round"
   pnpm install
   pnpm lint && pnpm typecheck && pnpm test
   git push origin main
   ```

   CI runs the same checks on the push. Merging deploys nothing.
3. **The first themed Saturday is 2026-12-05** (`OUTER_BOROUGHS_FROM`, `packages/engine/src/themes.ts`). Deploy before then: any day up to Friday 4 December is safe. **If the deploy is on 5 December or later, move the date first** to a Saturday after the deploy day; otherwise that day's daily changes under anyone who already played it. Moving the date means:
   - the constant;
   - the dates in `packages/engine/src/themes.test.ts`;
   - "5 December" in README.md, DESIGN.md (Coming back), `docs/proposals/themed-days.md` and `docs/question-balance.md`.

   Then run the checks and commit.
4. **Simulations** on the commit you'll deploy: `pnpm sim` and `pnpm sim --theme outerBoroughs` match `docs/question-balance.md`.
5. **Fly is logged in to the personal account:** `fly auth whoami`.

## The server

From the repo root, on `main` at the merge:

```sh
fly deploy . --config infra/fly/fly.toml --dockerfile apps/server/Dockerfile --ha=false --remote-only
fly status --app subway-seek-server            # exactly one machine, started
fly scale count 1 --app subway-seek-server     # never --ha
```

Or run **Deploy server** in GitHub Actions (manual; it runs the checks first).

Rounds in progress survive: sessions are restored from `/data/sessions.sqlite` within their 3-minute grace. A deploy mid-day rebuilds the same daily from the same seed.

**Check the server:**

```sh
curl https://subway-seek-server.fly.dev/health          # {"ok":true,…}
curl https://subway-seek-server.fly.dev/daily           # today's start; "theme": null until 5 December
curl https://subway-seek-server.fly.dev/daily/scores    # {"date":"…","n":…,"counts":[…]}
fly logs --app subway-seek-server --no-tail | tail -20  # the boot line; no "log sweep" line until logs are 90 days old
```

## The website

Build without any Google key and with the production addresses, from the repo root on `main` at the merge:

```sh
rm -rf apps/web/dist
VITE_GOOGLE_MAPS_API_KEY= VITE_MAP_PROVIDER= VITE_STREET= \
VITE_SERVER_URL=wss://subway-seek-server.fly.dev VITE_SITE_URL=https://subway-seek.pages.dev \
pnpm --filter @subway-seek/web build
grep -rlE 'AIza[0-9A-Za-z_-]{35}' apps/web/dist && echo "KEY FOUND: STOP" || echo "no key"
cd apps/web && npx wrangler pages deploy dist --project-name subway-seek --branch main --commit-hash "$(git rev-parse --short HEAD)"
```

`apps/web/.env.local` holds the real Google key, and Vite reads it in a production build, so the empty `VITE_GOOGLE_MAPS_API_KEY=` on the command line is what keeps the build keyless. Don't upload if the grep finds a key. Don't pass `--force`.

**Check the website** on https://subway-seek.pages.dev, in a **private window** (it counts as a first visit):

- `/`, `/hardest`, `/stamps` and `/play?practice` load with no console errors.
- The homepage's main button reads "Play your first round"; the daily is the link beside it.
- The first round: the guide (1 of 4), the next-move line under the tabs, a good next question with "Choose this question", the outlined Ask at the foot after choosing, the answer **at once** above the list, and the map framing what's left, the stations that answer ruled out framed in its color.
- Ride there: tap a station on the map; the top of Travel shows "There at … · … min · … changes" and each train, the route is drawn, and Ride there at the foot rides it to the minute shown. Stop riding there, or any move of your own, hands back.
- The Answers tab: the question asked, its answer, where and when, and before → after; tapping it frames on the map what it ruled out; the stations it could be, nearest first. On a phone, Give up is at the foot of this tab.
- Ride, get off at a station that could be theirs: "Checking this station…", then "Not here. N stations left."
- On a train: the stop list marks stations still possible; ▸ "Skip to next stop"; ▸▸ only after choosing a stop.
- Give up: "You gave up. The hider was at …" above the result, which says what the score is.
- In the same window, the daily: no good next question; no pause.
- Sound: nothing plays before the first tap; boarding plays the doors; no rumble unless turned on under Sound; Mute is remembered after a reload.
- A phone (390×844): the tab row fits, the numbers sit beside the clock, Mute and the ▾ sound list open upward.
- A finished daily shows "your standing shows once 20 others finish today (n so far)" until 20 have finished, then "better than N%".
- `/manifest.webmanifest` serves, and the head still has `viewport-fit=cover`.
- **On Saturday 5 December:** `GET /daily` says `"theme":"outerBoroughs"`, the daily starts at Atlantic Av–Barclays Ctr, Jackson Hts–Roosevelt Av, Jay St–MetroTech or Broadway Junction, the round line says "Outer boroughs", and no par shows.

## Rollback

Undo the website first if players see something wrong, and the server if it's misbehaving. They're independent.

- **Website:** in the Cloudflare dashboard, Workers & Pages → `subway-seek` → Deployments, open deployment `33d6ce93` (listed with source `a2c6f10`) and choose *Rollback to this deployment*. Or rebuild the same code, `3a2be42` in this repo, and upload it with the steps above:

  ```sh
  git worktree add /tmp/ss-3a2be42 3a2be42
  cd /tmp/ss-3a2be42 && pnpm install
  # then the website build and upload steps, here
  ```

- **Server:** deploy the previous image (no rebuild):

  ```sh
  fly releases --app subway-seek-server --image     # find the release before this one
  fly deploy --app subway-seek-server --config infra/fly/fly.toml \
    --image registry.fly.io/subway-seek-server:deployment-01M8ETYPCKPG15SJ4W190D0Q7X --ha=false
  ```

  The old server ignores what the new one added. Today's standings are rebuilt from the logs on the volume, which the old server doesn't read, so nothing is lost by going back.
- **Everything off:** `fly scale count 0 --app subway-seek-server`. The site then shows its connection error.

## After it's live

- Mark the deploy in GO-PUBLIC.md and LAUNCH.md, with the date and the commit.
- Watch `fly logs` the first evening.
- On 5 December, check the themed daily (above).
