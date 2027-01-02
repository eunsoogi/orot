import '../../../../test-support/mocks/memoryDatabase';
import { providerSuccess } from '@orot/model-runtime';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { daily, pattern, possibility } from '../testSupport/externalReportRuns';
import { steerablePlan } from '../testSupport/externalProviderAdapters';
import { runExternalVisit } from '../testSupport/externalVisitRun';
import { publicResponse } from '../testSupport/publicWebEvidenceTestSupport';
import { recapReport } from '../testSupport/reportRecapRun';
import { reportRoutes, type ReportRoute } from '../testSupport/reportRoutes';
import {
  answerBeforeSilence,
  staySilent,
  stopControl,
  throughSilence,
  useVirtualTime,
  type SilentPoint,
} from '../testSupport/silentReply';
import { pairRows } from '../../../../test-support/pairRows';

connectResponsesAccount();
beforeEach(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Network forbidden in this test'));
  useVirtualTime();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

type Run = (route: ReportRoute, silent?: SilentPoint) => Promise<number>;
/** Each run saves one report and returns the number of model requests. */
const reports: readonly [string, Run][] = [
  ['Daily Summary', (route, silent) => daily(route, 'short', silent)],
  [
    'Visit Questions',
    (route, silent) => runExternalVisit(route, 'short', silent),
  ],
  [
    'Disease Possibility',
    (route, silent) => possibility(route, 'short', silent),
  ],
  ['Health Pattern Finder', (route, silent) => pattern(route, 'short', silent)],
  ['Recap of a recording', recapReport],
];

/** The usual request count proves that no reply was cancelled and asked again. */
async function completesThroughSilence(run: Run, route: ReportRoute) {
  const usual = await throughSilence(run(route));
  expect(usual).toBeGreaterThan(0);
  for (const silent of ['first', 'middle'] as const) {
    jest.clearAllMocks();
    expect(await throughSilence(run(route, silent))).toBe(usual);
  }
}

/** Lets `replies` replies arrive, then the model never answers again. */
async function waitsForStop(run: Run, route: ReportRoute, replies: number) {
  answerBeforeSilence(replies);
  let settled = false;
  const outcome = run(route, 'never')
    .then(
      () => 'saved',
      (error: Error) => error.message,
    )
    .finally(() => {
      settled = true;
    });
  // Real local reads first. Then a day passes.
  for (const [steps, ms] of [
    [600, 1],
    [100, 864_000],
  ] as const)
    for (let step = 0; step < steps && !settled; step += 1) {
      await new Promise<void>(resolve => {
        setImmediate(resolve);
      });
      await jest.advanceTimersByTimeAsync(ms);
    }
  expect(settled).toBe(false);
  stopControl().abort();
  expect(await outcome).toMatch(/cancelled/);
}

const looksUp = ['Visit Questions', 'Disease Possibility'];
test.each(
  pairRows(
    reports.flatMap(([kind, run]) =>
      (looksUp.includes(kind) ? [0, 1] : [0]).map(replies => ({
        ...{ kind, run, replies },
      })),
    ),
    reportRoutes,
  ).map(([row, route]) => ({ ...row, route })),
)(
  '$kind with $route stays in progress for a day after $replies replies, and Stop ends it',
  ({ run, route, replies }) => waitsForStop(run, route, replies),
);
test.each(
  [
    ...pairRows(reports, reportRoutes),
    // The requests of these rows differ from every other row.
    ...reports.flatMap(report =>
      (report[0] === 'Recap of a recording'
        ? (['anthropic-api', 'private-cloud-compute'] as const)
        : (['on-device'] as const)
      ).map(route => [report, route] as const),
    ),
  ].map(([[kind, run], route]) => [kind, route, run] as const),
)(
  '%s with %s completes when each reply is silent for ten minutes',
  (_kind, route, run) => completesThroughSilence(run, route),
);

test('Disease Possibility with a model that accepts added instructions completes when each reply is silent for ten minutes', () =>
  completesThroughSilence(
    (route, silent) => possibility(route, 'short', silent),
    steerablePlan,
  ));

test('Disease Possibility uses and cites a public search that returns after ten minutes', async () => {
  const search = jest.fn(async () => {
    await staySilent('first', 'first');
    return providerSuccess(publicResponse);
  });
  await throughSilence(possibility('chatgpt-plan', 'short', undefined, search));
  expect(search).toHaveBeenCalledTimes(1);
});
