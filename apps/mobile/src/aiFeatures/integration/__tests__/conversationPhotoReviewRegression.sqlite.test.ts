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
  addMeal,
  runVisit as visit,
  visitNow as now,
  visitSearchRequest as request,
  type PhotoFixture as Fixture,
} from '../testSupport/visitConversationEvidenceFixture';
import {
  runVisitWithConversationEvidence,
  type VisitConversationEvidence,
} from '../visitConversationEvidenceRun';
import { visitRouteGenerationResult } from '../visitQuestionsRouteResult';

// Regression checks moved from the independent QA reproduction of bafc5307.
type Workflow = Parameters<
  Parameters<typeof diseaseRunnerWithConversation>[0]
>[0];
const day = 86_400_000;
const end = Date.parse(period.toExclusive);
const at = (ms: number) => new Date(ms).toISOString();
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

// Each row is one image reply and the descriptions allowed through.
test.each([
  [['피부암입니다.'], []],
  [['대상포진으로 보입니다'], []],
  [['손등의 습진'], []],
  [['피부염이 확실함'], []],
  [['백내장으로 확인'], []],
  [['백내장'], []],
  [['피부암입니다.', '손등의 붉은 반점', '백내장'], ['손등의 붉은 반점']],
  // A body location must not carry an unlisted condition name.
  [
    ['입술의 헤르페스', '손등의 붉은 반점', '백내장으로 확인'],
    ['손등의 붉은 반점'],
  ],
  [['입술 헤르페스 확정'], []],
  // A cause link is blocked while listed observations stay.
  [
    ['각질로 생긴 흰 반점', '손등 및 팔의 작은 점', '손등과 팔의 작은 점'],
    ['손등 및 팔의 작은 점', '손등과 팔의 작은 점'],
  ],
  // Ordinary shape words stay next to a blocked claim.
  [
    ['입술 헤르페스 확정', '팔의 원형 자국', '팔의 타원형 자국'],
    ['팔의 원형 자국', '팔의 타원형 자국'],
  ],
] as const)(
  'a diagnosis in an image reply never reaches any of the three results (%j)',
  async (reply, kept) => {
    const f = await openPhotoAnalysis({ reply: () => JSON.stringify(reply) });
    try {
      await f.approve();
      await f.add('1', Array(reply.length).fill(firstJPEG));
      const paths = [
        (await daily(f))?.facts,
        (await visit(f)).items,
        await disease(f),
      ].map(path => JSON.stringify(path ?? null));
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(3);
      for (const path of paths) {
        for (const claim of reply.filter(
          text => !(kept as readonly string[]).includes(text),
        ))
          expect(path).not.toContain(claim);
        for (const text of kept) expect(path).toContain(text);
      }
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
