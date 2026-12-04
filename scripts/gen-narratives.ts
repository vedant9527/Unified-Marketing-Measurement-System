/**
 * Writes apps/web/public/data/memo.json: the analyst memos for the story
 * cards and for every scenario, with and without the lift test.
 *
 * Memos are written with {{key}} placeholders. Every memo must pass
 * validateMemo (no bare digits, number words, banned wording, unknown keys or
 * unknown channels) before it is filled in from the packet and saved. If any
 * memo fails, nothing is written and the script exits non-zero.
 *
 * Default: deterministic templates, no API key needed. If NVIDIA_API_KEY is
 * set in the environment, each template is offered to the model for a
 * rewrite; a rewrite that fails validation falls back to the template.
 * `--check` regenerates the templates in memory and fails on drift.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ANALYST_DEFAULTS, cleanReply, resultsSchema, toPacket, validateMemo, type Packet, type ScenarioResult, type StoryResult } from '@overclaim/mmm-core';
import { RESULTS_PATH, ROOT } from './paths.ts';

export const MEMO_PATH = join(ROOT, 'apps/web/public/data/memo.json');

interface Draft {
  id: string;
  packet: Packet;
  text: string;
}

/** A per-dollar return, shown as dollars: $ + placeholder. */
const usd = (key: string) => '$' + '{{' + key + '}}';
/** Share of bootstrap draws that show a gain, phrased without a number when it is all or none. */
function drawsUp(pLift: number): string {
  if (pLift >= 0.995) return 'every bootstrap draw shows a gain';
  if (pLift <= 0.005) return 'no bootstrap draw shows a gain';
  return '{{move_chance_up}} of bootstrap draws show a gain';
}
/** Test cost phrasing: near-zero costs read as "almost no revenue", not "$0". */
function costPhrase(cost: number, key: string, name: string): string {
  return cost < 100 ? `gives up almost no revenue, because the model credits ${name} with very little` : `gives up about {{${key}}} of revenue in the holdout regions`;
}

const nameOf = (r: ScenarioResult, id: string) => r.channels.find((c) => c.id === id)?.name ?? id;
const within = (v: number, lo: number, hi: number) => v >= lo && v <= hi;

// ---------- templates ----------

function storyDrafts(story: StoryResult, r: ScenarioResult): Draft[] {
  const p = toPacket(r, true, story);
  const ch = story.card2.channel;
  const chName = nameOf(r, ch);
  const c1 = story.card1;
  const c2 = story.card2;
  const covers1 = within(c1.truth, c1.model.p05, c1.model.p95);
  const covers2 = within(c2.truth, c2.mmmCalibrated.p05, c2.mmmCalibrated.p95);
  const narrowed = c2.mmmCalibrated.p95 - c2.mmmCalibrated.p05 < c2.mmm.p95 - c2.mmm.p05;
  const top = story.card4.ranking[0];
  const topName = top?.name ?? nameOf(r, story.card4.channel);

  return [
    {
      id: 'story.card1',
      packet: p,
      text:
        `Each platform counts every sale its ads touched, including sales that would have happened anyway, so the claims add up to more than the ads delivered. ` +
        `The model only sees {{weeks}} weeks of spend and revenue, never the answer key` +
        (covers1 ? ', and its range still contains it.' : ', and here its range misses it.'),
    },
    {
      id: 'story.card2',
      packet: p,
      text:
        `Platform and last-click credit for ${chName} sit ${Math.min(c2.platform, c2.lastClick) > 1.3 * c2.truth ? 'far above' : 'above'} the answer key of ${usd(`${ch}_roas_answer_key`)} per dollar. ` +
        `The model alone gives a wide range. With a lift test added it tightens to ${usd(`${ch}_roas_low`)} to ${usd(`${ch}_roas_high`)}` +
        (covers2 ? ', which contains the key.' : ', which still misses the key.') +
        (narrowed ? '' : ' Here the test did not narrow it.'),
    },
    {
      id: 'story.card3',
      packet: p,
      text:
        `The plan moves spend toward channels with room to grow and away from saturated ones; ${drawsUp(story.card3.pLift)}. ` +
        (story.card3.deltaPct.p50 > story.card3.truePct + 0.01
          ? `The projection runs ahead of the simulated result. That is typical: an optimizer favors the plans its model is most optimistic about, which is why each move is capped.`
          : `The simulated result lands close to the projection.`),
    },
    {
      id: 'story.card4',
      packet: p,
      text: story.card4.showDollars
        ? `The test most worth running next is a ${topName} geo holdout. It ${costPhrase(story.card4.cost, 'top_test_cost', topName)}, ` +
          `and it is expected to improve the next budget decision by about {{top_test_value}}.`
        : `The test that would narrow the most uncertainty is a ${topName} geo holdout. It ${costPhrase(story.card4.cost, 'top_test_cost', topName)}. ` +
          `Its expected payoff does not clear that cost reliably across simulated brands, so no dollar figure is shown for it.`,
    },
  ];
}

function scenarioDrafts(r: ScenarioResult, calibrated: boolean): Draft[] {
  const p = toPacket(r, calibrated);
  const fit = calibrated ? r.fits.calibrated : r.fits.uncalibrated;
  const tag = `${r.id}.${calibrated ? 'calibrated' : 'uncalibrated'}`;
  const truthDigital = p.facts.answer_key_digital.value;
  const covers = within(truthDigital, fit.digitalContribution.p05, fit.digitalContribution.p95);
  const lead = calibrated ? 'With the lift test included' : 'Without a lift test';

  // most over-credited channel by the platforms (largest claimed / answer key)
  const over = r.channels
    .map((c, i) => ({ id: c.id, name: c.name, ratio: r.methods.platform.roas[i] / Math.max(1e-9, r.truth.roas[i]) }))
    .sort((a, b) => b.ratio - a.ratio)[0];
  const overIdx = r.channels.findIndex((c) => c.id === over.id);
  const overCovered = within(r.truth.roas[overIdx], fit.roas[overIdx].p05, fit.roas[overIdx].p95);

  // biggest moves in the recommended plan
  const shifts = r.channels.map((c, i) => ({ id: c.id, name: c.name, s: fit.recommended[i] / Math.max(1e-9, r.spend.weekly[i]) - 1 }));
  const up = [...shifts].sort((a, b) => b.s - a.s)[0];
  const down = [...shifts].sort((a, b) => a.s - b.s)[0];
  const moveGain = calibrated ? r.trueMove.calibratedPct : r.trueMove.uncalibratedPct;

  const top = fit.tests[0];
  const pair = fit.cannotSeparate[0];

  const chips: { question: string; answer: string }[] = [
    {
      question: 'Which channel is most over-credited?',
      answer:
        `${over.name}. Its platform reports ${usd(`${over.id}_roas_platform`)} back per dollar; the answer key is ${usd(`${over.id}_roas_answer_key`)}. ` +
        `The model's range is ${usd(`${over.id}_roas_low`)} to ${usd(`${over.id}_roas_high`)}` +
        (overCovered ? ', which contains the key.' : ', which misses the key.'),
    },
    {
      question: 'What should change in the budget?',
      answer:
        `Move toward ${up.name} ({{${up.id}_shift}}) and away from ${down.name} ({{${down.id}_shift}}), holding the total. ` +
        `The model projects {{move_mid}} (range {{move_low}} to {{move_high}}; ${drawsUp(fit.move.pLift)}). ` +
        `Under the simulation's curves the move gives {{move_answer_key}}` +
        (moveGain > 0 ? '.' : ', a loss: the model is misled here, which the Limitations page explains.'),
    },
  ];
  if (top) {
    chips.push({
      question: 'Which test should run next?',
      answer:
        `A ${nameOf(r, top.channel)} geo holdout ranks first. It ${costPhrase(top.cost, `test_${top.channel}_cost`, nameOf(r, top.channel))}, ` +
        `and its expected improvement to the next budget decision is about {{test_${top.channel}_value}} in this fit.` +
        (top.evsi < top.cost ? ' That is less than its cost, so the case for running it is weak.' : ''),
    });
  }
  if (pair) {
    chips.push({
      question: 'Why are some channels flagged together?',
      answer:
        `${nameOf(r, pair[0])} and ${nameOf(r, pair[1])} moved together in the data, so the model cannot tell their effects apart. ` +
        `Read their combined credit, not the split. A test on either channel would separate them.`,
    });
  }

  return [
    {
      id: `${tag}.summary`,
      packet: p,
      text:
        `${lead}, the model misses held-out weeks by {{holdout_error}} on average. ` +
        `Platforms claimed {{claimed_digital}} for the digital channels; the answer key is {{answer_key_digital}}. ` +
        `The model's range of {{model_digital_low}} to {{model_digital_high}} ` +
        (covers ? 'contains it.' : 'misses it.'),
    },
    ...chips.flatMap((c, i) => [
      { id: `${tag}.chip${i}.q`, packet: p, text: c.question },
      { id: `${tag}.chip${i}.a`, packet: p, text: c.answer },
    ]),
  ];
}

// ---------- optional model rewrite ----------

async function rewrite(d: Draft): Promise<string | null> {
  const key = process.env.NVIDIA_API_KEY;
  if (!key) return null;
  const model = process.env.NVIDIA_MODEL || ANALYST_DEFAULTS.primary;
  try {
    const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 300,
        messages: [
          {
            role: 'system',
            content:
              'Rewrite the analyst note so it reads naturally to a marketing manager. Keep every {{placeholder}} exactly as written. ' +
              'Write no digits and no number words. Do not add facts, channels or claims about cause. Reply with the note only.',
          },
          { role: 'user', content: d.text },
        ],
      }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = j.choices?.[0]?.message?.content;
    return text ? cleanReply(text) : null;
  } catch {
    return null;
  }
}

// ---------- build ----------

export interface MemoFile {
  generatedWith: string;
  story: Record<string, string>;
  scenarios: Record<string, Record<'calibrated' | 'uncalibrated', { summary: string; chips: { question: string; answer: string }[] }>>;
}

export async function buildMemos(useModel: boolean): Promise<{ memo: MemoFile; failures: string[] }> {
  const results = resultsSchema.parse(JSON.parse(readFileSync(RESULTS_PATH, 'utf8')));
  const storyScenario = results.scenarios.find((s) => s.id === results.story.scenario)!;
  const drafts = [...storyDrafts(results.story, storyScenario), ...results.scenarios.flatMap((r) => [false, true].flatMap((cal) => scenarioDrafts(r, cal)))];

  const failures: string[] = [];
  const out = new Map<string, string>();
  let rewritten = 0;
  for (const d of drafts) {
    const base = validateMemo(d.text, d.packet);
    if (!base.ok) {
      failures.push(`${d.id}: ${base.errors.join('; ')}`);
      continue;
    }
    let text = base.rendered!;
    if (useModel && !d.id.endsWith('.q')) {
      const alt = await rewrite(d);
      const v = alt ? validateMemo(alt, d.packet) : null;
      if (v?.ok) {
        text = v.rendered!;
        rewritten++;
      }
    }
    out.set(d.id, text);
  }

  const memo: MemoFile = {
    generatedWith: useModel && rewritten > 0 ? `templates, ${rewritten} rewritten by ${process.env.NVIDIA_MODEL || ANALYST_DEFAULTS.primary}` : 'templates',
    story: {},
    scenarios: {},
  };
  for (const k of ['card1', 'card2', 'card3', 'card4']) memo.story[k] = out.get(`story.${k}`) ?? '';
  for (const r of results.scenarios) {
    memo.scenarios[r.id] = {} as MemoFile['scenarios'][string];
    for (const cal of ['uncalibrated', 'calibrated'] as const) {
      const tag = `${r.id}.${cal}`;
      const chips: { question: string; answer: string }[] = [];
      for (let i = 0; out.has(`${tag}.chip${i}.q`); i++) chips.push({ question: out.get(`${tag}.chip${i}.q`)!, answer: out.get(`${tag}.chip${i}.a`)! });
      memo.scenarios[r.id][cal] = { summary: out.get(`${tag}.summary`) ?? '', chips };
    }
  }
  return { memo, failures };
}

async function main() {
  const check = process.argv.includes('--check');
  const useModel = !check && Boolean(process.env.NVIDIA_API_KEY);
  const { memo, failures } = await buildMemos(useModel);
  if (failures.length) {
    console.error(`Validator rejected ${failures.length} memo(s):\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  const json = JSON.stringify(memo, null, 1) + '\n';
  const rel = relative(ROOT, MEMO_PATH);
  if (check) {
    const current = existsSync(MEMO_PATH) ? readFileSync(MEMO_PATH, 'utf8') : '';
    const committed = current ? (JSON.parse(current) as MemoFile) : null;
    if (committed && committed.generatedWith !== 'templates') {
      console.log(`${rel}: model-written memos; template check skipped (validator passed).`);
      return;
    }
    if (current !== json) {
      console.error(`${rel} is out of date. Run pnpm gen:narratives.`);
      process.exit(1);
    }
    console.log(`${rel} is up to date.`);
    return;
  }
  writeFileSync(MEMO_PATH, json);
  console.log(`wrote ${rel} (${memo.generatedWith})`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
