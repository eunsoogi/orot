import { installNativeModule } from '../../../test-support/installNativeModule';
import { createAppleTurnNativeModule } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';
import {
  appleAnswerKindPlanSeal,
  appleAnswerKindScenarios,
  compareAppleAnswerKinds,
} from '../testSupport/appleConversationTurns/appleTurnAnswerPlan';
import {
  captureBenchmarkAnswer,
  noteBenchmarkGraph,
  noteBenchmarkPresentation,
} from '../testSupport/appleConversationTurns/appleTurnAnswerWitness';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.mock('../conversationWorkflowOutcome', () => {
  const actual = jest.requireActual('../conversationWorkflowOutcome');
  const { trackBenchmarkGraph } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnAnswerMocks',
  );
  return trackBenchmarkGraph(actual);
});
jest.mock('../../aiFeatures/integration/finishConversationWorkflow', () => {
  const actual = jest.requireActual(
    '../../aiFeatures/integration/finishConversationWorkflow',
  );
  const { trackBenchmarkPresentation } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnAnswerMocks',
  );
  return trackBenchmarkPresentation(actual);
});

import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';

jest.setTimeout(120_000);

const dataset = {
  days: 30,
  endAt: '2026-11-11T00:00:00Z',
  timeZone: 'Asia/Seoul',
  sourcesSha256: 'a'.repeat(64),
} as const;
const plan = appleAnswerKindPlanSeal(appleAnswerKindScenarios, dataset);

test('answer-kind bench seals exact synthetic prompts and excludes duplicate or retried samples', () => {
  const rows = appleAnswerKindScenarios.map(s => ({
    scenario: s.id,
    status: 'answer',
    round: 1,
    validatedAnswerKind: 'grounded' as const,
  }));
  const baseline = { sourceRevision: 'b'.repeat(40), plan, turns: rows };
  const variant = { sourceRevision: 'c'.repeat(40), plan, turns: rows };
  expect(appleAnswerKindScenarios).toHaveLength(20);
  expect(() =>
    appleAnswerKindPlanSeal(
      [
        { ...appleAnswerKindScenarios[0]!, question: 'changed' },
        ...appleAnswerKindScenarios.slice(1),
      ],
      dataset,
    ),
  ).toThrow('20 exact synthetic cases');
  expect(
    appleAnswerKindPlanSeal(appleAnswerKindScenarios, {
      ...dataset,
      sourcesSha256: 'b'.repeat(64),
    }).sha256,
  ).not.toBe(plan.sha256);
  expect(JSON.stringify(plan)).not.toContain(
    appleAnswerKindScenarios[0]!.question,
  );
  expect(compareAppleAnswerKinds(plan, baseline, variant)).toMatchObject({
    matches: 20,
  });
  for (const bad of [
    { ...variant, turns: [...rows.slice(0, 19), rows[0]!] },
    { ...variant, turns: [{ ...rows[0]!, round: 2 }, ...rows.slice(1)] },
    { ...variant, plan: { ...plan, sha256: '0'.repeat(64) } },
    { ...variant, sourceRevision: baseline.sourceRevision },
  ])
    expect(compareAppleAnswerKinds(plan, baseline, bad)).toEqual({
      status: 'invalid_cohort',
    });
  const changed = [
    { ...rows[0]!, validatedAnswerKind: 'conversation' as const },
    ...rows.slice(1),
  ];
  expect(
    compareAppleAnswerKinds(plan, baseline, { ...variant, turns: changed }),
  ).toMatchObject({
    status: 'meets_threshold',
    matches: 19,
  });
  const failure = {
    ...rows[1]!,
    status: 'failure',
    validatedAnswerKind: undefined,
  };
  expect(
    compareAppleAnswerKinds(plan, baseline, {
      ...variant,
      turns: [changed[0]!, failure, ...rows.slice(2)],
    }),
  ).toMatchObject({ status: 'below_threshold', matches: 18 });
});

test('answer-kind bench rejects stale graph/presentation identities, duplicate receipts and overlap', async () => {
  const graph = { status: 'result', value: { answerKind: 'conversation' } };
  const accepted = { status: 'answer', containsSyntheticFixtureBody: true };
  const displayed = { status: 'answer' };
  const noWitness = [
    async () => ({ status: 'answer' }),
    async () => {
      noteBenchmarkGraph(graph, accepted);
      noteBenchmarkPresentation({ ...accepted }, displayed);
      return displayed;
    },
    async () => {
      noteBenchmarkGraph(graph, accepted);
      noteBenchmarkGraph(graph, accepted);
      noteBenchmarkPresentation(accepted, displayed);
      return displayed;
    },
    async () => {
      noteBenchmarkGraph(graph, accepted);
      noteBenchmarkGraph({ status: 'invalid_output' }, { status: 'failure' });
      noteBenchmarkPresentation(accepted, displayed);
      return displayed;
    },
    async () => {
      noteBenchmarkGraph(graph, accepted);
      noteBenchmarkPresentation(accepted, displayed);
      return { status: 'failure' };
    },
  ];
  for (const run of noWitness)
    expect(
      (await captureBenchmarkAnswer(run)).validatedAnswerKind,
    ).toBeUndefined();
  // Concurrent async owner scopes may never share their result.
  const [live, unrelated] = await Promise.all([
    captureBenchmarkAnswer(async () => {
      noteBenchmarkGraph(graph, accepted);
      await Promise.resolve();
      noteBenchmarkPresentation(accepted, displayed);
      return displayed;
    }),
    captureBenchmarkAnswer(async () => displayed),
  ]);
  expect(live.validatedAnswerKind).toBe('conversation');
  expect(unrelated.validatedAnswerKind).toBeUndefined();
});

test('answer-kind bench counts the app-accepted scripted terminal, not the reviewer or rejected answer', async () => {
  let kind: 'conversation' | 'invalid' = 'conversation';
  const { transport } = scriptedTransport(() => kind, true);
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  try {
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { openMigratedMemoryDatabase } =
      require('../../../test-support/withMigratedDatabase') as typeof import('../../../test-support/withMigratedDatabase');
    const db = await openMigratedMemoryDatabase();
    try {
      const services = await appleTurnServices(db.database);
      const scenario = APPLE_TURN_SCENARIOS[0]!;
      const good = await runAppleTurn(services, scenario, 1);
      const goodStages = native.take().map(r => r.stage);
      // The combined template proposal supplies the opening for independent review.
      expect(goodStages).toEqual([
        'template_choice',
        'first_reply_review',
        'answer',
      ]);
      expect(good.status).toBe('answer');
      expect(good.validatedAnswerKind).toBe('conversation');
      kind = 'invalid';
      const bad = await runAppleTurn(services, scenario, 2);
      const badStages = native.take().map(r => r.stage);
      expect(badStages).toContain('answer');
      expect(bad.status).not.toBe('answer');
      expect(bad.validatedAnswerKind).toBeUndefined();
      for (const outcome of [good, bad]) {
        expect(JSON.stringify(outcome)).not.toContain('합성 첫 답변이에요');
        expect(JSON.stringify(outcome)).not.toContain('합성 답변이에요');
      }
    } finally {
      db.close();
    }
  } finally {
    restore();
  }
});
