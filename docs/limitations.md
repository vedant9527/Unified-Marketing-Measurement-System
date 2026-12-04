# Limitations

The site's Limitations page (`?view=limits`) is the reader-facing version of this list and pulls its numbers live from `coverage.json`. This file is the same content for people reading the repository.

1. **The answer key only exists for simulated brands.** Every grade compares a method against a simulation whose true ad effect is written into the code. Real data gets ranges and a plan, never a grade. The simulator deliberately breaks the model's assumptions (Weibull carryover vs geometric, logistic vs Hill saturation, drifting effects, AR(1) heavy-tailed noise, a level shift), but it was written by the same person and cannot contain the surprises real data holds.
2. **A media mix model reads patterns, not experiments.** When spend chases demand (Demand Mirage), the uncalibrated Search range misses the answer key in most seeds and the recommended budget move loses revenue in most seeds. Only experiments show what ads caused. See `docs/coverage.md` for current figures.
3. **Coverage is close to 90%, not at it everywhere.** Long carryover (Slow Burn) and demand-chasing spend (Demand Mirage) push coverage below target before calibration.
4. **Short tests cannot pin down long carryover.** A six-week holdout with a four-week cooldown sees only part of a TV effect that lasts months; in some seeds adding the test widens the TV range. The Lab flags it when it happens. A longer cooldown (eight weeks) was tried and did not fix it.
5. **Projections run hotter than results.** The optimizer favors plans where the model is too optimistic (the optimizer's curse). Median projections exceed median simulated results in every brand. Moves are capped at ±30% per channel.
6. **Ranges come from resampling.** Moving-block bootstrap with hyperparameters re-tuned each draw. They capture sampling noise and tuning, not uncertainty about the model's form.
7. **Simulated lift tests are clean.** Known standard error, no spillover, perfect region matching. The value of a test counts only revenue forgone in holdout regions.
8. **Platform and last-click numbers are stylized assumptions** (inflated share of true effect plus a share of baseline sales; last-click credits tracked digital conversions).
9. **The story seed is a typical seed, chosen by a published rule** (see `docs/coverage.md`, "How the story seed is chosen"). Other seeds behave as the coverage tables say.
