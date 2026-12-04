# Overclaim

**An answer key for ad measurement.** Every ad platform grades its own homework. Overclaim checks those grades against simulated brands whose real channel effects are known, then shows where the next dollar should go and which experiment is worth running next.

> Status: **story and sandbox (P1)**. The engine, a four-card phone story, a Plan tab that re-optimizes in the browser, a Lab that grades every method, and a Limitations page are built. The live AI analyst comes next. The original class project is preserved at the tag [`v0-class-project`](../../tree/v0-class-project).

## The site

- **Story** (phone first, about 30 seconds): what platforms claimed vs the answer key, how four methods compare on one channel, a capped budget move, and the next test worth running.
- **Plan**: change the total budget, lock channels or set your own shifts. The optimizer re-runs in a Web Worker over the saved bootstrap draws, and the projection is shown next to what the simulation says the move would really do.
- **Lab**: pick any of the five brands, toggle the lift test, and see each method against the answer key, the recovery scorecard and the ranked next tests.
- **Limitations**: what the lab cannot tell you, with live coverage numbers.

Every view lives in the URL (zod-validated), so **Copy link** shares the exact state. Analyst memos are written with `{{key}}` placeholders and must pass a validator (no digits, number words, unknown channels or banned wording) before the numbers are filled in.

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
                     optimizer, value of information, results schema, memo validator
scripts/             build-story.ts (results.json + drift check), coverage.ts,
                     gen-narratives.ts (validated memos), lint-wording.ts
apps/web/            Vite + React + Tailwind app: story, Plan (Web Worker optimizer),
                     Lab, Limitations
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
- `pnpm coverage`: the coverage report (50 seeds × 5 scenarios, about 8 minutes). It also picks each brand's story seed.
- `pnpm gen:narratives`: writes the analyst memos. Templates by default; if `NVIDIA_API_KEY` is set in the environment, a model may reword them, and any rewrite that fails the validator falls back to the template. Add `--check` to fail on drift.
- `uv run pytest validation/`: the independent Python checks.

## Deploy

`vercel.json` builds `apps/web` from the workspace root and serves it as a static site. Import the repository in Vercel with the root directory left at the repository root; no environment variables are needed.

## Limits

The answer key exists only for simulated brands. On real data, an MMM shows patterns in spend and revenue, not proof that one moved the other; lift tests are what anchor it. The full list is in [docs/limitations.md](docs/limitations.md) and on the site's Limitations page.

Built by Vedant Chawardol.
