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
  staySilent,
  throughSilence,
  useVirtualTime,
  type SilentPoint,
} from '../testSupport/silentReply';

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

describe.each(reports)('%s', (_kind, run) => {
  test.each(reportRoutes)(
    'with %s completes when each reply is silent for ten minutes',
    route => completesThroughSilence(run, route),
  );
});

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
