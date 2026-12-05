# Launch checklist

The resume link goes live only when every credibility gate below holds. Status as of the P3 build, 2026-12-04.

## Credibility gates

| Gate | How it is checked | Status |
|---|---|---|
| Coverage report published, as measured | `pnpm coverage` writes [coverage.md](coverage.md) (50 seeds × 5 brands) | Done |
| Story numbers cannot drift from `results.json` | `pnpm build:story --check` in CI | Done |
| Analyst memos pass the validator and match results | `pnpm gen:narratives --check` in CI | Done |
| Banned wording absent from source, docs, README and memos | `pnpm lint:wording` in CI (the Limitations page is the only exemption) | Done |
| A failure case ships in plain sight | Demand Mirage on the Limitations page: uncalibrated Search range covers the answer key in 4% of seeds; the budget move raises revenue in 28% | Done |
| Limitations page and honest README | [limitations.md](limitations.md), the site's Limitations view, README "Limits" | Done |
| Independent check of the math | `uv run pytest validation/` (Python oracle) in CI | Done |
| Site works with no API key | Saved memos, phrase-parsing Copilot, live box reports itself off | Done |
| Live analyst: every served answer validated, at least 5/6 adversarial declined | `pnpm eval:analyst` with `NVIDIA_API_KEY` set; writes [analyst-evals.md](analyst-evals.md) | **Passed 2026-12-05**: 12/12 served answers validated, 6/6 adversarial, 7/8 grounding, 4/4 honesty, 10/10 Copilot |
| Copilot: at least 90% exact plans on the parse cases | Same run | **Passed 2026-12-05**: 10/10 |
| NVIDIA free-tier terms allow a public demo | Read the terms at build.nvidia.com before adding the key in Vercel | **Pending: owner** |
| Server key is server-only | `NVIDIA_API_KEY` is read only by the Edge function (`server/analyst-edge.ts`, bundled to `api/analyst.js`) and never `VITE_`-prefixed; the client bundle has no key | Done |
| Endpoint guards | Kill switch, rate limits, circuit breaker, timeouts, same-origin check (tests in `analyst.test.ts`) | Done |
| Production deploy | Push (done 2026-12-05), import in Vercel with the repository root, optional analyst env vars | **Pending: owner** |
| Mobile story check on a real phone | Open the deployed link on a phone; card 3 reachable in under 30 seconds | **Pending: after deploy** |

## Before sharing the link

1. Run `pnpm eval:analyst` with the key and commit `docs/analyst-evals.md`. If a gate misses, set `ANALYST_ENABLED=false` in Vercel and launch with the saved memos and the phrase-parsing Copilot.
2. Push and deploy. Set `NVIDIA_API_KEY` and `IP_HASH_SALT` in Vercel only after the terms check.
3. Open the deployed site on a phone and on a laptop; try the story, the Plan Copilot (including Apply) and the Lab ask box.
4. Then add the link to the resume and portfolio.
