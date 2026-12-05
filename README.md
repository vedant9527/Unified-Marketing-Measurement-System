# Overclaim

**An answer key for ad measurement.** Every ad platform grades its own homework. Overclaim checks those grades against simulated brands whose real channel effects are known, then shows where the next dollar should go and which experiment is worth running next.

> Status: **all phases built (P4)**. The engine, a four-card phone story, a Plan tab that re-optimizes in the browser with a budget Copilot, a Lab that grades every method, a Your data tab (beta) for your own CSV, a Limitations page and an optional live AI analyst are built. Launch gates: [docs/launch-checklist.md](docs/launch-checklist.md). The original class project is preserved at the tag [`v0-class-project`](../../tree/v0-class-project).

## The site

- **Story** (phone first, about 30 seconds): what platforms claimed vs the answer key, how four methods compare on one channel, a capped budget move, and the next test worth running.
- **Plan**: change the total budget, lock channels or set your own shifts, or describe a change in words ("move 10% from TV to Search"). The optimizer re-runs in a Web Worker over the saved bootstrap draws, and the projection is shown next to what the simulation says the move would really do.
- **Lab**: pick any of the five brands, toggle the lift test, and see each method against the answer key, the recovery scorecard and the ranked next tests.
- **Your data** (beta, desktop): upload a weekly CSV, map its columns, fix problems in place, and fit the same model in your browser. The file never leaves the tab, and there is no answer key, so nothing is graded.
- **Limitations**: what the lab cannot tell you, with live coverage numbers.

Every view lives in the URL (zod-validated), so **Copy link** shares the exact state. Analyst memos are written with `{{key}}` placeholders and must pass a validator (no digits, number words, unknown channels or banned wording) before the numbers are filled in.

## Copilot

The Plan tab's **Describe a budget change** box turns a request into arguments for one tool, `simulate_reallocation` (per-channel changes in percent or dollars, an optional channel that absorbs the difference, an optional total). The proposal card shows each channel's shift with a hollow marker for the plan on screen and a solid marker for the proposal, the simulated projection and the answer-key result. Nothing changes until **Apply**.

- Common phrasings are parsed in the browser, so the Copilot works with no API key. Anything else goes to the model in `copilot` mode on the same endpoint, and its JSON is checked against the scenario's channels before a proposal is shown.
- Shifts are capped at ±30% per channel and the total at 70–130%; the card says when a cap or a locked channel changes the request.
- The eval set has 10 Copilot cases, scored on whether the reply resolves to exactly the expected plan. The gate is 90%.

## Your data (beta)

- **Format.** `date` (one row per week), `revenue` or `conversions`, one to eight `spend_*` columns, optional `ctrl_*` columns. At least 40 weeks; up to 520 weeks and 5 MB. A template downloads from the tab.
- **Mapping.** Column roles are guessed from the headers (template, Robyn-style `tv_S`, `*_spend`, `cost_*`) and shown over a five-row preview, each with a role picker.
- **Five recoverable errors**, each with a fix and "Use sample instead": a missing column (fix the mapping), unreadable dates (drop those rows), duplicate dates (add them up), blank, non-numeric or negative cells (treat as zero), and size (keep the latest 520 weeks, or add history). Warnings cover short history, gaps, mostly-zero channels and channels that move together.
- **Fit.** The Web Worker runs the same engine with 100 resampling draws on a reduced search, labeled indicative. Channels reach the engine as `ch_1..n`; column names never leave the page and never reach a model.
- **Sample.** A simulated brand exported as CSV, so the tab can be tried without data.

## Live analyst (optional)

The Lab's **Ask about this brand** box sends free-form questions to a model on NVIDIA's free tier through one Edge function, [`server/analyst-edge.ts`](server/analyst-edge.ts) (deployed as the bundled `api/analyst.js`). The site works fully without it; with no key the box says live questions are off and the saved memos stand in.

- **No invented numbers.** The model sees the brand's findings and a table of `{{key}}` placeholders, never the values. Its reply goes through the same validator as the saved memos. A rejected reply is retried once at temperature 0 with the errors attached, then the fallback model is tried, then the saved memo is shown. Unvalidated text never reaches the page; the stream starts only after the check.
- **Declines.** Obvious injection or secret-fishing is declined before any model call; the model is told to decline off-topic, real-company and unlisted-channel questions.
- **Cost guard.** Kill switch, per-IP and global rate limits per isolate, an answer cache, a 30-minute circuit breaker on 401/403/404/410/429, 8-second attempts inside a 15-second budget, same-origin only. If Upstash credentials are present, shared daily caps switch on too. A spent free quota means the saved memo shows, never a bill.
- **Evals.** [`evals/analyst-cases.json`](evals/analyst-cases.json) holds 18 analyst cases (8 grounding, 6 adversarial, 4 honesty baits) and the 10 Copilot cases. `pnpm eval:analyst` runs them and writes `docs/analyst-evals.md` (last run: 17/18 analyst cases and 10/10 Copilot cases; every gate passed). `--probe` saves raw replies from each model with thinking on and off, for diagnosing failures. Gates: every served answer validated, at least 5 of 6 adversarial declined, at least 7 of 8 grounding answers using the expected placeholders, at least 3 of 4 honesty baits hedged. A daily workflow checks that both model IDs are still in NVIDIA's catalog.

Environment variables (server only, never `VITE_`-prefixed):

| Variable | Default | Purpose |
|---|---|---|
| `NVIDIA_API_KEY` | none | Turns the live analyst on |
| `NVIDIA_MODEL` / `NVIDIA_FALLBACK_MODEL` | `nvidia/nemotron-3.5-lightning-30b-a3b` / `nvidia/nemotron-3.5-bolt-e4b` | Models, in order |
| `ANALYST_ENABLED` | `true` | Set `false` to switch it off (Vercel applies env changes on the next deployment; redeploying takes one click) |
| `IP_HASH_SALT` | random per isolate | Salt for hashed IPs; set it to enable shared per-IP caps |
| `ALLOWED_ORIGINS` | same origin | Extra origins allowed to call the endpoint |
| `ANALYST_IP_PER_MIN`, `ANALYST_GLOBAL_PER_MIN`, `ANALYST_IP_DAILY`, `ANALYST_GLOBAL_DAILY` | 4, 30, 25, 800 | Limits |
| `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_*`) | none | Shared daily caps |

## What it does

It compares four views of the same ad spend:

1. **Platform-reported:** what each ad platform or media vendor says it earned.
2. **Last-click:** credit to the last ad clicked before a sale.
3. **MMM:** a marketing mix model fit to weekly spend and revenue.
4. **MMM + lift test:** the same model with geo-holdout readouts used as priors.

All four are scored against an answer key, because the data comes from simulated brands with known effects.

## Scenarios

| Scenario | What makes it hard |
|---|---|
| Clean Room | Nothing. The world follows the model's own assumptions (a sanity check). |
| Brand Harvest | Brand search collects sales that would have happened anyway; platforms count them. |
| Slow Burn | TV peaks three weeks after airing; last-click gives it nothing. |
| Twins | TV and Radio are always bought together; the data cannot separate them without a test. |
| Demand Mirage | Hidden demand raises both search spend and sales. The model is confidently wrong here until a Search lift test is added. This failure is shipped on purpose. |

Every scenario except Clean Room is deliberately built unlike the model:

- Weibull carryover
- logistic saturation
- multiplicative seasonality
- 20% drift in returns
- autocorrelated heavy-tailed noise
- a baseline jump at week 60

## How the model works

- **Media transform.** Each channel gets geometric adstock, then Hill saturation, alongside trend, two Fourier pairs, holidays and a price control.
- **Coefficients.** Non-negative regularized regression with lift-test priors. A test's readout sets the prior mean, and its error bar sets the prior weight.
- **Hyperparameters.** Chosen by blocked 3-fold holdout error plus a lift-calibration term. Saturation is limited to 10–90% at typical spend.
- **Ranges.** A moving-block bootstrap that re-tunes hyperparameters on every draw. Ranges are reported as "90% range" with no inflation factor.
- **Budget move.** Weekly steady-state units. Each channel stays within ±30% of current weekly spend, and the total is held.
- **Next test.** Value of information is estimated from the bootstrap draws (EVPPI, plus EVSI for a 20% geo holdout over 6 weeks), then ranked by expected value minus forgone revenue.

Coverage over 50 seeds per scenario is published in [docs/coverage.md](docs/coverage.md), as measured.

## Repository

```
packages/mmm-core/   TypeScript engine: transforms, fit, bootstrap, generator,
                     optimizer, value of information, results schema, memo validator,
                     live analyst (prompt, retry loop, HTTP handler), Copilot
                     (simulate_reallocation schema, phrase parser, resolver),
                     CSV parsing and mapping, upload fit
server/analyst-edge.ts  source of the Vercel Edge function (wraps the analyst handler)
api/analyst.js       the deployed Edge function: generated by `pnpm build:edge`, do not edit
evals/               analyst and Copilot eval cases
scripts/             build-story.ts (results.json + drift check), coverage.ts,
                     gen-narratives.ts (validated memos), eval-analyst.ts, lint-wording.ts
apps/web/            Vite + React + Tailwind app: story, Plan (Web Worker optimizer),
                     Lab, Your data, Limitations
validation/          Python oracle (numpy/scipy, pytest): checks transforms, the
                     coefficient solve, optimizer units and the story numbers
```

## Run it

Install dependencies, then run the checks in order:

```bash
pnpm install
pnpm -r test
pnpm coverage
pnpm build:story
pnpm gen:narratives
uv run pytest validation/
pnpm --filter web dev
```

- `pnpm -r test`: engine tests, including 50-seed recovery.
- `pnpm build:story`: rebuilds `apps/web/public/data/results.json`. Add `--check` to fail on drift.
- `pnpm build:edge`: bundles the Edge function into `api/analyst.js` (it inlines results.json, so run it after `build:story`). Add `--check` to fail on drift.
- `pnpm coverage`: the coverage report (50 seeds × 5 scenarios, about 8 minutes). It also picks each brand's story seed.
- `pnpm gen:narratives`: writes the analyst memos. Templates by default; if `NVIDIA_API_KEY` is set in the environment, a model may reword them, and any rewrite that fails the validator falls back to the template. Add `--check` to fail on drift.
- `pnpm eval:analyst`: the live analyst eval (needs `NVIDIA_API_KEY` in the environment; skips without it). `--health` only checks the model IDs.
- `uv run pytest validation/`: the independent Python checks.

`pnpm --filter web dev` serves `/api/analyst` through the same handler, using whatever analyst variables are set in your shell.

## Deploy

`vercel.json` builds `apps/web` from the workspace root and serves it as a static site. Import the repository in Vercel with the root directory left at the repository root. No environment variables are needed for the site; add `NVIDIA_API_KEY` (and ideally `IP_HASH_SALT`) to turn on the live analyst.

## Limits

The answer key exists only for simulated brands. On real data, an MMM shows patterns in spend and revenue, not proof that one moved the other; lift tests are what anchor it. The full list is in [docs/limitations.md](docs/limitations.md) and on the site's Limitations page.

Built by Vedant Chawardol.
