import { createRecordRepository } from '@orot/storage';
import { visitConversationToolReach } from '../../../agent/visitQuestions/conversationEvidenceTool';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { generateDailyReportWithCalendar } from '../dailyReportGenerationRun';
import { runDailyReportWithSupplement } from '../dailyReportSupplementRun';
import {
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import {
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import {
  addMeal,
  runVisit,
  visitNow,
  visitSearchRequest,
} from '../testSupport/visitConversationEvidenceFixture';
import { runVisitWithConversationEvidence } from '../visitConversationEvidenceRun';

const reportNow = () => '2035-01-01T12:00:00.000Z';

/** One new Daily Summary with one synthetic photo, saved to SQLite. `late`
 * runs as the save starts, after every earlier proof has passed. */
async function savedDaily(
  reply: string,
  late?: (f: Fixture) => Promise<unknown>,
) {
  const f = await openPhotoAnalysis({ reply: () => JSON.stringify([reply]) });
  const calendar = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: reportNow(),
  });
  if (calendar.status !== 'ready') throw new Error('Expected a day.');
  await createRecordRepository(f.archive).put(
    'health_observation',
    calendarTestObservation,
  );
  const storage = createDailyReportStorage(f.archive);
  await f.approve();
  await f.add('1', [firstJPEG], 1, '2035-01-01T02:00:00.000Z');
  const result = await runDailyReportWithSupplement({
    selected: f.selected,
    day: calendar.context,
    includesSystemCalendar: false,
    signal: f.photo.controller.signal,
    run: supplement =>
      generateDailyReportWithCalendar(
        {
          data: createLocalEvidenceData(f.archive),
          storage: {
            ...storage,
            save: async (...args) => {
              await late?.(f);
              return storage.save(...args);
            },
          },
          consent: { authorize: async () => 'authorized' },
          now: reportNow,
          createRunId: () => 'photo-boundary-run',
          resolveSelected: async () => selectedReportProvider(reportProvider()),
          deadlineContext: createDailyReportDeadlineContext(),
          ...(supplement ? { conversationSupplement: supplement } : {}),
        },
        calendarTestRequest(),
        calendar,
      ),
  });
  const loaded = await storage.lookup(calendar.context.identity);
  return { f, result, loaded: JSON.stringify(loaded), status: loaded.status };
}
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

/** A bundle is one protected file. One whose stored count does not match is
 * read, found unusable and skipped, so reading goes on to older bundles: the
 * total read can then exceed budget plus the last bundle size minus one. */
test('a newest bundle with a mismatched count is skipped after its read (nine read, four sent)', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    const at = (i: number) =>
      new Date(Date.parse(visitNow()) - (4 - i) * 60_000).toISOString();
    for (let i = 1; i <= 3; i += 1)
      await f.add(String(i), Array(3).fill(firstJPEG), i === 3 ? 2 : 3, at(i));
    await f.run({
      target: { kind: 'visit_questions', mode: 'new' },
      budget: { images: 4, characters: 400 },
    });
    const read = await Promise.all(
      f.read.mock.results.map(
        async result => ((await result.value) as string[]).length,
      ),
    );
    expect(read).toEqual([3, 3, 3]);
    const sent = f.photo.startPhotoResponse.mock.calls.map(
      ([, , { directPhoto }]) =>
        'jpegBase64s' in directPhoto ? directPhoto.jpegBase64s.length : 1,
    );
    expect(sent.reduce((sum, count) => sum + count, 0)).toBe(4);
  } finally {
    f.close();
  }
});
