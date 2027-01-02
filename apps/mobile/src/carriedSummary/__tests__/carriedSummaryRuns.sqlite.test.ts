import '../../../test-support/mocks/conversationExecution';
import { formatDateTime } from '../../i18n';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { noteCarriedReport } from '../../storage/carriedSummaryStore';
import {
  carriedReportSaved,
  carriedSummaryModules,
  openCarriedSummaryRuns,
} from '../carriedSummaryRuns';
import {
  later,
  routeNames,
  routes,
  settle,
  summaryAnswer,
  withCarriedSummary,
} from '../testSupport/carriedSummaryHarness';

const earlier = ['앞선 요약 문장입니다.'];

describe.each(routeNames)('%s', route => {
  const run = (
    exercise: Parameters<typeof withCarriedSummary>[1],
  ): Promise<void> => withCarriedSummary(routes[route], exercise);

  test('each report adds exactly one request, sent after it is saved', () =>
    run(async f => {
      let savedFirst: unknown;
      f.respond(async () => {
        savedFirst = (
          await f.database.execute(
            "SELECT count(*) AS n FROM daily_report_heads WHERE active_run_id = 'daily-1'",
          )
        ).rows[0]?.n;
        return summaryAnswer('첫 요약입니다.');
      });
      const { reportRequests } = await f.daily();
      await settle();
      expect(reportRequests).toBe(1);
      expect(savedFirst).toBe(1);
      expect(f.requests).toHaveLength(1);
      // Opening the saved day again, or returning to the app, is no new report.
      await f.daily('unused-run');
      f.leaveApp();
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(1);
      // An ordinary turn is no report either.
      await f.turn('ordinary', later(3));
      await settle();
      expect(f.requests).toHaveLength(1);
      await f.possibility();
      await settle();
      expect(f.requests).toHaveLength(2);
    }));

  test('a Daily Summary made in chat counts as one report', () =>
    run(async f => {
      const { result } = await f.daily();
      await settle();
      expect(f.requests).toHaveLength(1);
      await f.turn('daily-turn', later(5), {
        question: '오늘 하루를 요약해 주세요',
        answer: '화면용 하루 요약 본문',
        dailyReport: {
          identity: result.report.identity,
          runId: result.runId,
          revision: 1,
        },
      });
      await settle();
      expect(f.requests).toHaveLength(1);
      await f.possibility();
      await settle();
      expect(f.requests).toHaveLength(2);
      // The report went through the saved day; only the person's words remain.
      expect(f.input().turns).toEqual([
        {
          q: [formatDateTime(new Date(later(5))), '오늘 하루를 요약해 주세요'],
        },
      ]);
    }));

  test('reports saved while the app is not in front share one request on return', () =>
    run(async f => {
      await f.earlierSummary();
      f.leaveApp();
      await f.daily();
      await f.possibility();
      await settle();
      expect(f.requests).toHaveLength(0);
      expect(await f.summary()).toEqual(earlier);
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(
        f
          .input()
          .reports.map((report: { kind: string | [string, string] }) =>
            Array.isArray(report.kind) ? report.kind[0] : report.kind,
          )
          .sort(),
      ).toEqual(['daily_summary', 'disease_possibility']);
      expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
    }));

  test('a report whose process ended waits for the next report', () =>
    run(async f => {
      await f.earlierSummary();
      // Only the stored report and its note are left of the ended process.
      const { store } = carriedSummaryModules;
      carriedSummaryModules.store = () => Promise.reject(new Error('Ended.'));
      await f.daily();
      carriedSummaryModules.store = store;
      await noteCarriedReport(
        f.database,
        { kind: 'daily', id: 'daily-1', revision: '' },
        later(3),
      );
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(0);
      await f.possibility();
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(f.input().reports).toHaveLength(2);
    }));

  test.each([
    ['is not JSON', async () => '요약을 쓸 수 없어요.'],
    ['has no claim', async () => summaryAnswer()],
    ['has a claim that is no text', async () => '{"claims":["문장입니다.",3]}'],
    [
      'is one claim over the size',
      async () => summaryAnswer('가'.repeat(9000)),
    ],
    [
      'fails',
      async () => {
        throw new Error('Synthetic model failure.');
      },
    ],
  ])('when the answer %s, report and earlier summary stay', (_name, answer) =>
    run(async f => {
      await f.earlierSummary();
      f.respond(answer);
      const { result } = await f.daily();
      await settle();
      expect(result.status).toBe('completed');
      expect(f.requests).toHaveLength(1);
      expect(await f.summary()).toEqual(earlier);
      // The same failed request is not sent again on return.
      f.leaveApp();
      f.enterApp();
      await settle();
      expect(f.requests).toHaveLength(1);
      // Its report goes into the summary of the next one.
      f.respond(() => summaryAnswer('다음 요약입니다.'));
      await f.possibility();
      await settle();
      expect(f.requests).toHaveLength(2);
      expect(f.input().reports).toHaveLength(2);
      expect(await f.summary()).toEqual(['다음 요약입니다.']);
    }),
  );

  test('a turn after the last report is only in the input of the next summary', () =>
    run(async f => {
      await f.daily();
      await settle();
      await f.turn('after-report', later(5));
      await settle();
      expect(f.requests).toHaveLength(1);
      expect(JSON.stringify(f.requests)).not.toContain('after-report');
      expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
      await f.possibility();
      await settle();
      expect(JSON.stringify(f.input().turns)).toContain('after-report');
    }));

  test('the summary is written to no log', () =>
    run(async f => {
      const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
        level => jest.spyOn(console, level).mockImplementation(() => {}),
      );
      try {
        await f.daily();
        await settle();
        expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
        for (const log of logs)
          expect(JSON.stringify(log.mock.calls)).not.toContain('새 요약');
      } finally {
        logs.forEach(log => log.mockRestore());
      }
    }));
});

test('without consent to send Conversation content nothing is sent, also after a change of model', () =>
  withCarriedSummary(routes['on-device'], async f => {
    await f.daily();
    await settle();
    expect(f.requests).toHaveLength(1);
    f.select(routes.remote);
    f.authorize.mockImplementation(async request =>
      request.providerId === 'summary-model'
        ? 'renewal_required'
        : 'authorized',
    );
    await f.possibility();
    await settle();
    expect(f.authorize).toHaveBeenCalledTimes(1);
    expect(f.requests).toHaveLength(1);
    expect(await f.summary()).toEqual(['새 요약 문장입니다.']);
  }));

test('a permission reader that could open a question is never used', () =>
  withCarriedSummary(routes.remote, async f => {
    f.leaveApp();
    const authorize = jest.fn(async () => 'authorized' as const);
    // The model is ready, so only the refusal of the reader stops the request.
    const close = openCarriedSummaryRuns({
      consent: { authorize },
      resolveSelected: async () => selectedTextProvider(f.provider, true),
    });
    await f.possibility();
    await settle();
    close();
    expect(authorize).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
  }));

test('a database that cannot store the note never fails the report', async () => {
  const fail = async () => {
    throw new Error('Synthetic storage failure.');
  };
  await expect(
    carriedReportSaved(
      { execute: fail, transaction: fail },
      { kind: 'daily', id: 'daily-1', revision: '' },
    ),
  ).resolves.toBeUndefined();
});
