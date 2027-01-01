import '../../../../test-support/mocks/memoryDatabase';
import { AppState } from 'react-native';
import { captureOverviewAppState } from '../../../routes/overview/testSupport/overviewHeartForegroundFixture';
import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import {
  cutNextReports,
  sentRequests,
  type CutReply,
} from '../testSupport/cutReply';
import { daily, pattern, possibility } from '../testSupport/externalReportRuns';
import { runExternalVisit } from '../testSupport/externalVisitRun';
import { recapReport } from '../testSupport/reportRecapRun';
import {
  isAppleRoute,
  reportRoutes,
  type ReportRoute,
} from '../testSupport/reportRoutes';
import {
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

/** Each run saves and reopens one report and returns the number of model requests.
 * A run that does not end with a report throws, after it proved that nothing was kept. */
type Run = (route: ReportRoute, silent?: SilentPoint) => Promise<number>;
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
/** Only these providers name the window as the end of a reply. Every other one
 * names its output limit for both. */
const namesWindow = (route: ReportRoute) =>
  isAppleRoute(route) || route === 'anthropic-api';

const cases = reports.flatMap(([kind, run]) =>
  reportRoutes.flatMap(route =>
    (['output', 'window'] as const)
      .filter(
        at =>
          at === 'output' ||
          // The recap asks for its reply in one piece, and a full Apple window then
          // looks like a request that was too large.
          (namesWindow(route) &&
            (kind !== 'Recap of a recording' || !isAppleRoute(route))),
      )
      .map(at => ({ kind, run, route, at })),
  ),
);

const attempt = (
  run: Run,
  route: ReportRoute,
  cuts: number,
  at: CutReply['cut'],
  silent?: SilentPoint,
) => {
  jest.clearAllMocks();
  cutNextReports(cuts, at);
  return throughSilence(run(route, silent));
};

/** Every report and every model once. The first test below has them all. */
const paired = [
  ...pairRows(reports, reportRoutes),
  // The paired recap row ends with another failure than `output_length_limit`.
  ...reports
    .filter(([kind]) => kind === 'Recap of a recording')
    .map(report => [report, 'chatgpt-plan'] as const),
].map(([[kind, run], route]) => ({
  ...{ kind, run, route, at: 'output' as const },
}));
const outputCases = cases.filter(({ at }) => at === 'output');
const windowCases = cases.filter(({ at }) => at === 'window');

test.each(outputCases)(
  '$kind with $route is asked for once more after a cut at its $at limit',
  async ({ run, route, at }) => {
    const usual = await attempt(run, route, 0, at);
    // Silence before the replies changes nothing: only the size limit repeats a request.
    for (const silent of [undefined, 'first'] as const) {
      expect(await attempt(run, route, 1, at, silent)).toBe(usual + 1);
      const sent = sentRequests();
      const cut = sent.findIndex(request => request.cut);
      expect(sent.filter(request => request.cut)).toHaveLength(1);
      expect(sent[cut + 1]?.body).toBe(sent[cut]?.body);
    }
  },
);

test.each(paired)(
  '$kind with $route fails after a second cut at its $at limit and is never asked for a third time',
  async ({ run, route, at }) => {
    await expect(attempt(run, route, 9, at)).rejects.toThrow(
      /failed|failure|unavailable/u,
    );
    const sent = sentRequests();
    expect(sent.filter(request => request.cut)).toHaveLength(2);
    expect(sent.at(-1)?.body).toBe(sent.at(-2)?.body);
  },
);

// Report owners keep their existing context-limit result contracts.
const contextFailure: Readonly<Record<string, string>> = {
  'Daily Summary': JSON.stringify({
    status: 'failed',
    code: 'budget_exceeded',
  }),
  'Visit Questions': JSON.stringify({
    status: 'unavailable',
    message: '이 요청은 선택한 모델이 한 번에 처리할 수 있는 범위를 넘었어요.',
    providerErrorCode: 'context_limit',
    memoryStatus: 'not_searched',
  }),
  'Disease Possibility': JSON.stringify({
    status: 'failure',
    kind: 'provider_context_limit',
  }),
  'Health Pattern Finder': JSON.stringify({
    status: 'failed',
    kind: 'provider_context_limit',
  }),
  'Recap of a recording': JSON.stringify({
    status: 'unavailable',
    errorCode: 'context_limit',
    partialStream: true,
  }),
};

function expectNoRepeatedReport() {
  const sent = sentRequests();
  expect(sent.filter(request => request.cut)).toHaveLength(1);
  // Earlier lookups remain allowed; nothing is sent after the context refusal.
  expect(sent.at(-1)?.cut).toBe(true);
}

test.each(windowCases)(
  '$kind with $route never repeats a context refusal even if a complete reply follows',
  async ({ kind, run, route }) => {
    // The ordinary run still completes its existing report or recap checks.
    await expect(attempt(run, route, 0, 'window')).resolves.toBeGreaterThan(0);
    for (const silent of [undefined, 'first'] as const) {
      await expect(
        attempt(run, route, 1, 'window', silent),
      ).rejects.toMatchObject({ message: contextFailure[kind] });
      expectNoRepeatedReport();
    }
  },
);

// Health Pattern Finder ends its work when the app is left, with its first request too.
test.each(
  pairRows(
    reports.filter(([kind]) => kind !== 'Health Pattern Finder'),
    reportRoutes,
  ).map(([[kind, run], route]) => ({ kind, run, route })),
)(
  '$kind with $route finishes its second request while the app is left, locked and opened again',
  async ({ run, route }) => {
    const usual = await attempt(run, route, 0, 'output');
    const phase = AppState.currentState;
    const app = captureOverviewAppState();
    const leave = jest.fn(() => {
      for (const next of ['inactive', 'background', 'active'] as const)
        app.move(next);
    });
    try {
      jest.clearAllMocks();
      cutNextReports(1, 'output', leave);
      expect(await throughSilence(run(route))).toBe(usual + 1);
      expect(leave).toHaveBeenCalledTimes(1);
    } finally {
      app.restore();
      AppState.currentState = phase;
    }
  },
);
