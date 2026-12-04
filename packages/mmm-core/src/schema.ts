import { z } from 'zod';

export const RESULTS_SCHEMA_VERSION = 1;

const num = z.number().finite();
const interval = z.object({ p05: num, p25: num, p50: num, p75: num, p95: num });
const hyper = z.object({ theta: num, kMult: num, s: num });
const channelId = z.string().regex(/^[a-z_]+$/);

const testValue = z.object({
  channel: channelId,
  evppi: num,
  evsi: num,
  cost: num,
  spendSaved: num,
  net: num,
  widthNow: num,
  widthAfter: num,
});

const curve = z.object({ x: z.array(num), p05: z.array(num), p50: z.array(num), p95: z.array(num) });

const fitResult = z.object({
  holdoutMape: num,
  hyper: z.array(hyper),
  contribution: z.array(interval),
  roas: z.array(interval),
  mroas: z.array(interval),
  digitalContribution: interval,
  recommended: z.array(num),
  bounds: z.object({ lo: z.array(num), hi: z.array(num), total: num }),
  move: z.object({ delta: interval, deltaPct: interval, pLift: num }),
  tests: z.array(testValue),
  curves: z.array(curve),
  cannotSeparate: z.array(z.tuple([channelId, channelId])),
  recovery: z.object({ contribution: z.array(z.boolean()), roas: z.array(z.boolean()), mroas: z.array(z.boolean()) }),
});

export const scenarioResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  blurb: z.string(),
  flaws: z.array(z.string()),
  seed: z.number().int(),
  weeks: z.number().int(),
  startDate: z.string(),
  channels: z.array(z.object({ id: channelId, name: z.string(), kind: z.enum(['offline', 'digital']) })),
  spend: z.object({ total: z.array(num), weekly: z.array(num) }),
  revenueTotal: num,
  liftTests: z.array(
    z.object({ channel: channelId, start: z.number().int(), end: z.number().int(), cooldown: z.number().int(), holdout: num, measured: num, lo: num, hi: num, truth: num }),
  ),
  truth: z.object({ contribution: z.array(num), roas: z.array(num), mroas: z.array(num), curves: z.array(z.array(num)) }),
  methods: z.object({
    platform: z.object({ contribution: z.array(num), roas: z.array(num) }),
    lastClick: z.object({ contribution: z.array(num), roas: z.array(num) }),
  }),
  fits: z.object({ uncalibrated: fitResult, calibrated: fitResult }),
  trueMove: z.object({ calibrated: num, calibratedPct: num, uncalibrated: num, uncalibratedPct: num }),
});

export const storySchema = z.object({
  scenario: z.string(),
  card1: z.object({ claimed: num, truth: num, model: interval }),
  card2: z.object({
    channel: channelId,
    platform: num,
    lastClick: num,
    mmm: interval,
    mmmCalibrated: interval,
    truth: num,
    /** Same channel in the confounded scenario, where the uncalibrated model misses. */
    confounded: z.object({
      scenario: z.string(),
      platform: num,
      lastClick: num,
      mmm: interval,
      mmmCalibrated: interval,
      truth: num,
    }),
  }),
  card3: z.object({
    deltaPct: interval,
    pLift: num,
    truePct: num,
    weeklyDelta: interval,
    channels: z.array(z.object({ id: channelId, name: z.string() })),
    current: z.array(num),
    plan: z.array(num),
    lo: z.array(num),
    hi: z.array(num),
  }),
  card4: z.object({
    channel: channelId,
    cost: num,
    evsi: num,
    evppi: num,
    widthNow: num,
    widthAfter: num,
    /** Dollar value shown only when the test beat its cost in at least 80% of coverage seeds. */
    showDollars: z.boolean(),
    seedsBeatingCost: num,
    ranking: z.array(z.object({ channel: channelId, name: z.string(), widthNow: num, widthAfter: num, cost: num, evsi: num })),
  }),
});

export const resultsSchema = z.object({
  schemaVersion: z.literal(RESULTS_SCHEMA_VERSION),
  engine: z.object({
    version: z.string(),
    pointGrid: z.string(),
    bootstrapGrid: z.string(),
    draws: z.number().int(),
    blockLength: z.number().int(),
    folds: z.number().int(),
    horizonWeeks: z.number().int(),
  }),
  story: storySchema,
  scenarios: z.array(scenarioResultSchema),
});

export type ScenarioResult = z.infer<typeof scenarioResultSchema>;
export type StoryResult = z.infer<typeof storySchema>;
export type Results = z.infer<typeof resultsSchema>;
export type FitResult = ScenarioResult['fits']['calibrated'];
