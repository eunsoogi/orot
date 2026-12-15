import { visitConversationToolReach } from '../../../agent/visitQuestions/conversationEvidenceTool';
import { openPhotoAnalysis } from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import {
  addMeal,
  runVisit,
  visitNow,
  visitSearchRequest,
} from '../testSupport/visitConversationEvidenceFixture';
import { runVisitWithConversationEvidence } from '../visitConversationEvidenceRun';
import { savedDaily } from '../testSupport/dailyPhotoSaveFixture';

type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;

test('a confirmed condition from an image is never kept in the saved Daily Summary', async () => {
  const run = await savedDaily('백내장으로 확인');
  try {
    expect(run.status).toBe('saved');
    expect(run.loaded).not.toContain('백내장');
  } finally {
    run.f.close();
  }
});

const late: readonly [
  string,
  ((f: Fixture) => Promise<unknown>) | undefined,
][] = [
  ['nothing changes', undefined],
  ['a direct database delete without a notice', f => f.remove('1')],
];
test.each(late)(
  'a used photo changed as the Daily save starts (%s)',
  async (_case, change) => {
    const run = await savedDaily('손등의 붉은 부위', change);
    try {
      expect(run.result).toMatchObject(
        change
          ? { status: 'failed', code: 'source_unconfirmed_after_dispatch' }
          : { status: 'completed' },
      );
      // A fenced run reads as stale and shows no report body.
      expect(run.status).toBe(change ? 'stale' : 'saved');
      expect(run.loaded.includes('손등의 붉은 부위')).toBe(!change);
    } finally {
      run.f.close();
    }
  },
);

test('without the meal permission only meals the period tool could read are counted', async () => {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const reach = visitConversationToolReach(timeZone, visitNow());
  const start = Date.parse(reach.fromInclusive);
  const f = await openPhotoAnalysis();
  try {
    await f.approve('text');
    await addMeal(f, 'out', 'c', new Date(start - 3_600_000).toISOString());
    expect((await runVisit(f)).conversation.notices()).toEqual([]);
    await addMeal(f, 'in', 'b', reach.fromInclusive);
    expect((await runVisit(f)).conversation.notices()).toEqual([
      expect.stringMatching(/식단 기록 1건/),
    ]);
  } finally {
    f.close();
  }
});

test('the period tool reads exactly the counted reach', async () => {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const reach = visitConversationToolReach(timeZone, visitNow());
  const day = (at: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(at));
  const first = day(Date.parse(reach.fromInclusive));
  const before = day(Date.parse(reach.fromInclusive) - 1);
  const f = await openPhotoAnalysis();
  try {
    await f.approve('meal');
    await addMeal(f, 'in', 'b', reach.fromInclusive);
    const signal = f.photo.controller.signal;
    await runVisitWithConversationEvidence({
      selected: f.selected,
      signal,
      metadata: new Map(),
      artifacts: false,
      now: visitNow,
      run: async conversation => {
        const read = (date: string) =>
          conversation.tool!.search({
            ...visitSearchRequest(signal),
            input: { fromDate: date, toDate: date },
          });
        const admitted = await read(first);
        expect('items' in admitted && admitted.items).toHaveLength(1);
        await expect(read(before)).rejects.toThrow();
      },
    });
  } finally {
    f.close();
  }
});
