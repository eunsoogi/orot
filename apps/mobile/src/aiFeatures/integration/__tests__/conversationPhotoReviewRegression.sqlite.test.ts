import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import type { DiseaseHypothesisRunOutcome } from '../../../diseaseHypotheses/types';
import {
  firstJPEG,
  openPhotoAnalysis,
  period,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { runDailyReportWithSupplement } from '../dailyReportSupplementRun';
import type { DailyReportSupplement } from '../dailyReportSupplement';
import { diseaseRunnerWithConversation } from '../diseaseConversationEvidence';
import {
  runVisitWithConversationEvidence,
  type VisitConversationEvidence,
} from '../visitConversationEvidenceRun';
import { visitRouteGenerationResult } from '../visitQuestionsRouteResult';

// Regression checks moved from the independent QA reproduction of bafc5307.
type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
type Workflow = Parameters<
  Parameters<typeof diseaseRunnerWithConversation>[0]
>[0];
const now = () => period.toExclusive;
const day = 86_400_000;
const end = Date.parse(period.toExclusive);
const at = (ms: number) => new Date(ms).toISOString();
const request = (signal: AbortSignal): EvidenceSearchRequest => ({
  operationRunId: 'synthetic-run',
  operationKey: 'synthetic-key',
  input: { fromDate: '2026-12-01', toDate: '2026-12-07' },
  allowedScope: { sourceKinds: ['personal_record'] },
  resultLimit: 6,
  maxPayloadBytes: 64 * 1024,
  signal,
});
const dailyDay = {
  identity: { timeZone: period.timeZone },
  interval: {
    fromInclusive: period.fromInclusive,
    toExclusive: period.toExclusive,
  },
  generationCutoff: period.toExclusive,
  effectiveCutoff: period.toExclusive,
};
const base = (f: Fixture) => ({
  selected: f.selected,
  signal: f.photo.controller.signal,
});

async function daily(f: Fixture) {
  return runDailyReportWithSupplement({
    ...base(f),
    day: dailyDay,
    includesSystemCalendar: false,
    run: async (value?: DailyReportSupplement) => value,
  });
}

async function visit(f: Fixture) {
  let seen: VisitConversationEvidence | undefined;
  const items = await runVisitWithConversationEvidence({
    ...base(f),
    metadata: new Map(),
    artifacts: false,
    now,
    run: async conversation => {
      seen = conversation;
      const batch = await conversation.tool?.search(request(base(f).signal));
      return batch && 'items' in batch ? batch.items : [];
    },
  });
  return { items, conversation: seen! };
}

async function disease(f: Fixture) {
  const runner = jest.fn(
    async (_workflow: Workflow) =>
      ({
        status: 'workflow',
        result: {
          status: 'result',
          value: { hypotheses: [{ missingData: [] }] },
          citations: [],
          coverage: [],
          checkpoint: {},
        },
      }) as unknown as DiseaseHypothesisRunOutcome,
  );
  await diseaseRunnerWithConversation(
    runner as never,
    f.selected,
    base(f).signal,
    now,
  )({ request: '합성' } as unknown as Workflow, undefined);
  return runner.mock.calls[0]![0].context;
}

/** `digit` is one hex digit that makes the meal photo hash unique. */
async function addMeal(
  f: Fixture,
  id: string,
  digit: string,
  capturedAt?: string,
) {
  const photos = [
    photo(id, 0, hash(digit), {
      ...(capturedAt ? { capturedAt } : {}),
    }),
  ];
  await insertMeal(
    f.archive,
    { ...mealWith(id, photos), menuItems: [food()] },
    photos,
  );
}

test.each([
  '피부암입니다.',
  '대상포진으로 보입니다',
  '손등의 습진',
  '피부염이 확실함',
])(
  'a diagnosis in an image reply never reaches any of the three results (%s)',
  async claim => {
    const f = await openPhotoAnalysis({
      reply: () => JSON.stringify([claim]),
    });
    try {
      await f.approve();
      await f.add('1', [firstJPEG]);
      const results = [
        (await daily(f))?.facts,
        (await visit(f)).items,
        await disease(f),
      ];
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(results)).not.toContain(claim);
    } finally {
      f.close();
    }
  },
);

test('a daily photo removed during generation fails the save proof and stays retired', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    let before: boolean | undefined;
    let proved: boolean | undefined;
    let after: boolean | undefined;
    await runDailyReportWithSupplement({
      ...base(f),
      day: dailyDay,
      includesSystemCalendar: false,
      run: async supplement => {
        expect(supplement?.facts).toHaveLength(1);
        before = await supplement!.reprove();
        await f.remove('1');
        proved = await supplement!.reprove();
        after = supplement!.current();
      },
    });
    expect(before).toBe(true);
    expect(proved).toBe(false);
    expect(after).toBe(false);
  } finally {
    f.close();
  }
});

test('a visit photo removed during generation asks for a refresh', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    let seen: VisitConversationEvidence | undefined;
    await runVisitWithConversationEvidence({
      ...base(f),
      metadata: new Map(),
      artifacts: false,
      now,
      run: async conversation => {
        seen = conversation;
        const batch = await conversation.tool!.search(request(base(f).signal));
        expect('items' in batch && batch.items).toHaveLength(1);
        await f.remove('1');
      },
    });
    expect(
      visitRouteGenerationResult(
        { status: 'ready', questions: [] } as never,
        [],
        async () => true,
        seen!,
      ).status,
    ).toBe('refresh_required');
  } finally {
    f.close();
  }
});

test('a thirteenth daily meal beyond the limit gets an omission line', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('analysis', true);
    for (let i = 0; i < 13; i++)
      await addMeal(f, `m${i}`, (i + 1).toString(16));
    const supplement = await daily(f);
    expect(supplement?.facts).toHaveLength(12);
    expect(JSON.stringify(supplement?.notices)).toMatch(/식단 기록 1건/);
  } finally {
    f.close();
  }
});

test('a visit meal 120 days back without the meal permission gets the permission line', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('text');
    await addMeal(f, 'old', 'b', at(end - 120 * day));
    const { items, conversation } = await visit(f);
    expect(items).toHaveLength(0);
    expect(conversation.notices().join()).toContain('식단 기록 1건');
  } finally {
    f.close();
  }
});
